'use strict';
const $=id=>document.getElementById(id);
const {iface}=MM;
const client=cockpit.dbus(MM.service,{bus:'system',superuser:'require'});
const api=MM.adapter(client);
let selected='', snapshot=null, busy=false, loading=false, available=false, generation=0, tab='status', closed=false, rerun=false, readError=false, timer;
const drafts=new Map(), logs=new Map(), networkSeen=new Map();
function el(tag,text,cls) { const e=document.createElement(tag); if(text!==undefined) e.textContent=String(text); if(cls)e.className=cls; return e; }
function set(id,text){$(id).textContent=text;}
function show(id,text){set(id,text||'');$(id).hidden=!text;}
function error(e){show('error',e?.message||e?.problem||String(e));}
function notice(text){show('notice',text);}
function display(v){return v===undefined||v===null||v===''?'—':String(v);}
function pairs(node,rows){node.replaceChildren(...rows.flatMap(([k,v])=>[el('dt',k),el('dd',display(v))]));}
function saveDraft(){if(selected)drafts.set(selected,{number:$('number').value,message:$('message').value,ussd:$('ussd-input').value});}
function select(path){if(path===selected)return;saveDraft();selected=path;generation++;snapshot=null;available=false;const d=drafts.get(path)||{};$('number').value=d.number||'';$('message').value=d.message||'';$('ussd-input').value=d.ussd||'';notice('');show('error','');set('length',`${[...$('message').value].length} characters`);$('content').hidden=true;renderLog();controls();}
function selectTab(name){tab=name;for(const b of document.querySelectorAll('.tab')) b.setAttribute('aria-pressed',String(b.dataset.tab===name));for(const n of ['status','sms','ussd'])$(n+'-panel').hidden=n!==name;}
function log(text){if(!selected)return;const list=logs.get(selected)||[];list.push(text);if(list.length>200)list.shift();logs.set(selected,list);renderLog();}
function renderLog(){const n=$('ussd-log');n.replaceChildren(...(logs.get(selected)||[]).map(t=>el('div',t,'ussd-line')));n.scrollTop=n.scrollHeight;}
function controls(){const s=snapshot, ready=available&&!!s&&!closed, blocked=!ready||busy; $('modems').disabled=busy||!$('modems').options.length||!$('modems').value; $('refresh').disabled=busy||loading||closed;
    for(const id of ['number','message','send-sms'])$(id).disabled=blocked||!s?.messaging||!!s?.smsError;
    for(const id of ['signal-on','signal-off'])$(id).disabled=blocked||!s?.signal;
    $('restart-radio').disabled=blocked||!MM.maintenanceAllowed(s?.modem.State,'radio');
    $('reboot-modem').disabled=blocked||!MM.maintenanceAllowed(s?.modem.State,'reboot');
    const us=s?.ussd?.State; $('ussd-input').disabled=blocked||![1,3].includes(us);$('ussd-send').disabled=$('ussd-input').disabled; $('ussd-cancel').disabled=blocked||![2,3].includes(us);$('ussd-clear').disabled=busy||!selected;
    set('ussd-label',us===3?'Reply to network':'USSD code');set('ussd-send',us===3?'Reply':'Send');
    const smsBlocked=blocked||!s?.messaging||!!s?.smsError;
    for(const b of $('messages').querySelectorAll('button'))b.disabled=smsBlocked;
    $('sms-filter').disabled=smsBlocked;
    $('sms-group').disabled=smsBlocked;
    $('sms-delete-all').disabled=smsBlocked||!s?.messages.length;
}
function render(s){const m=s.modem,g=s.gpp||{},sim=s.sim||{}; $('content').hidden=false;show('empty','');set('updated','Updated '+new Date().toLocaleTimeString());set('state',MM.state(m.State));set('technology',MM.technology(m.AccessTechnologies));
    const [q,recent]=m.SignalQuality||[];set('quality',Number.isFinite(q)?`${q}%`:'—');$('quality-bar').hidden=!Number.isFinite(q);if(Number.isFinite(q))$('quality-bar').value=q;set('freshness',Number.isFinite(q)?(recent?'Recent measurement':'Cached measurement'):'Not reported');
    pairs($('details'),[['Manufacturer',m.Manufacturer],['Model',m.Model],['Firmware',m.Revision],['Operator',g.OperatorName],['Operator code',g.OperatorCode],['Registration',s.gpp?MM.registration(g.RegistrationState):'Not exposed'],['SIM',m.Sim&&m.Sim!=='/'?(m.State===2?'Locked':(s.sim?.Active===false?'Inactive':'Present')):'Not available'],['SIM operator',sim.OperatorName],['Primary port',m.PrimaryPort],['Ports',(m.Ports||[]).map(([p,t])=>`${p} (${MM.portType(t)})`).join(', ')],['Configured band IDs',(m.CurrentBands||[]).join(', ')]]);
    const radio=MM.radio(s.signal);set('signal-note',!s.signal?'Extended signal interface not exposed.':`${s.signal.Rate?`Polling every ${s.signal.Rate} seconds.`:'Periodic polling disabled.'}${radio.length?'':' No measurements reported yet.'}`);pairs($('signal'),radio);
    const bearers=$('bearers');bearers.replaceChildren();if(!s.bearers.length)bearers.append(el('p','No data bearers reported.','muted'));for(const [path,b] of s.bearers){const box=el('div',undefined,'bearer');box.append(el('h3',`Bearer ${path.split('/').pop()} · ${b.Connected?'Connected':'Disconnected'}`));const dl=el('dl');pairs(dl,[['Interface',b.Interface],['APN',b.Properties?.apn],['IPv4',b.Ip4Config?.address],['IPv6',b.Ip6Config?.address]]);box.append(dl);bearers.append(box);}
    set('sms-note',!s.messaging?'SMS interface not exposed.':s.smsError?`Unable to read messages: ${s.smsError}`:'Messages stored by ModemManager. Incoming and outgoing messages refresh automatically.');
    renderMessages(s);
    const u=s.ussd;set('ussd-state',u?MM.ussdState(u.State):'Unavailable');set('ussd-note',!u?'USSD interface not exposed.':u.State===3?'Network is waiting for your reply.':u.State===2?'A network request is active.':'Enter a code supplied by your mobile operator.');
    if(u){const seen=networkSeen.get(selected)||{};for(const k of ['NetworkNotification','NetworkRequest']){if(u[k]&&u[k]!==seen[k])log('Network: '+u[k]);}networkSeen.set(selected,{NetworkNotification:u.NetworkNotification,NetworkRequest:u.NetworkRequest});}
    controls();
}
function renderMessages(s) {
    const filter=$('sms-filter').value, grouped=$('sms-group').getAttribute('aria-pressed')==='true';
    const {counts,groups}=MM.smsView(s.messages,filter,grouped);
    const labels={all:'All',incoming:'Incoming',outgoing:'Outgoing',unknown:'Unknown direction'};
    const readable=s.messaging&&!s.smsError;
    for(const option of $('sms-filter').options)option.textContent=labels[option.value]+(readable?` (${counts[option.value]})`:'');
    const total=counts.all, visible=counts[filter];
    set('sms-count',readable?(filter==='all'?`${total} ${total===1?'message':'messages'}`:`${visible} of ${total} messages`):'');
    // Avoid rebuilding rows on an unchanged poll; keep keyboard focus.
    const key=JSON.stringify([selected,s.smsError,s.messaging!=null,s.messages,filter,grouped]);
    const list=$('messages');if(list.dataset.key===key)return;
    list.dataset.key=key;list.replaceChildren();
    if(!readable||!visible){list.append(el('p',s.smsError?'Message list unavailable.':!s.messaging?'SMS unavailable.':total?'No messages match this filter.':'No messages.','muted'));return;}
    for(const [number,entries] of groups){
        if(grouped)list.append(el('h3',`${number||'Unknown number'} (${entries.length})`,'sms-group-heading'));
        for(const [path,sms] of entries){
            const row=el('div',undefined,'message'),head=el('div',undefined,'message-head');
            const direction=MM.smsDirection(sms);
            head.append(el('strong',sms.Number||'Unknown number'),el('span',labels[direction],`sms-direction ${direction}`),el('span',MM.smsState(sms.State),'message-meta'),el('span',sms.Timestamp||'','message-meta'),el('span',undefined,'spacer'));
            const del=el('button','Delete');del.addEventListener('click',()=>deleteSms(path));head.append(del);
            row.append(head,el('div',sms.Text||(sms.Data?'Binary message (not displayed)':'No text'),'message-text'));
            if(sms.DeliveryState!=null&&sms.State===5&&sms.DeliveryState!==256)row.append(el('div',`Delivery state code: ${sms.DeliveryState}`,'message-meta'));
            list.append(row);
        }
    }
}
function changeSmsView(){if(snapshot){renderMessages(snapshot);controls();}}
async function readProperties(objects,path,i){if(!path||path==='/')return null;if(objects[path]?.[i])return objects[path][i];try{return await api.getAll(path,i);}catch{return null;}}
async function refresh(){if(closed)return;if(loading||busy){rerun=true;return;}clearTimeout(timer);loading=true;rerun=false;controls();let epoch=generation;
    try{const objects=await api.objects();if(epoch!==generation||busy||closed)return;const paths=MM.modems(objects), selector=$('modems');const opts=paths.map(p=>[p,MM.modemName(p,objects[p][iface.modem])]);const key=JSON.stringify(opts);if(selector.dataset.key!==key){selector.dataset.key=key;selector.replaceChildren(...opts.map(([p,n])=>{const o=el('option',n);o.value=p;return o;}));}
        if(!paths.includes(selected))select(paths[0]||'');selector.value=selected;epoch=generation;
        if(!selected){snapshot=null;available=false;$('content').hidden=true;show('empty','No modems detected. Check ModemManager and the modem connection.');set('updated','');return;}
        const path=selected, o=objects[path],m=o[iface.modem];const s={modem:m,gpp:o[iface.gpp],signal:o[iface.signal],messaging:o[iface.messaging],ussd:o[iface.ussd],messages:[],bearers:[]};
        const tasks=[readProperties(objects,m.Sim,iface.sim).then(x=>s.sim=x),Promise.all((m.Bearers||[]).map(async p=>[p,await readProperties(objects,p,iface.bearer)])).then(x=>s.bearers=x.filter(([,b])=>b))];
        if(s.messaging)tasks.push((async()=>{try{const paths=Array.isArray(s.messaging.Messages)?s.messaging.Messages:await api.list(path);const results=await Promise.all(paths.map(async p=>[p,await readProperties(objects,p,iface.sms)]));s.messages=results.filter(([,x])=>x).sort((a,b)=>String(b[1].Timestamp||'').localeCompare(String(a[1].Timestamp||''))||b[0].localeCompare(a[0],undefined,{numeric:true}));if(results.some(([,x])=>!x))s.smsError='One or more SMS objects disappeared or could not be read; refresh to retry.';}catch(e){s.smsError=e.message||String(e);}})());
        await Promise.all(tasks);if(epoch!==generation||busy||closed)return;snapshot=s;available=true;if(readError){show('error','');readError=false;}render(s);
    }catch(e){if(epoch===generation&&!busy){available=false;snapshot=null;readError=true;$('content').hidden=true;show('empty','Unable to read ModemManager. Enable Cockpit administrative access and verify that ModemManager is running.');error(e);}}
    finally{loading=false;controls();if(!closed)timer=setTimeout(refresh,rerun&&!busy?0:5000);}}
function run(task){if(busy||!available||!snapshot||!selected||closed)return;busy=true;generation++;clearTimeout(timer);show('error','');notice('');controls();const path=selected;Promise.resolve().then(()=>task(path)).catch(error).finally(()=>{busy=false;available=false;controls();refresh();});}
function deleteSms(path){if(!available||busy||snapshot?.smsError||!snapshot?.messages.some(([p])=>p===path))return;if(!window.confirm('Delete this SMS from modem storage?'))return;run(async modem=>{await api.remove(modem,path);notice('Message deleted.');});}
function deleteAllSms(){
    if(!available||busy||closed||!snapshot?.messaging||snapshot.smsError)return;
    const paths=[...new Set(snapshot.messages.map(([path])=>path))];
    if(!paths.length)return;
    const name=MM.modemName(selected,snapshot.modem);
    if(!window.confirm(`Permanently delete all ${paths.length} messages currently listed for ${name}, including messages hidden by the filter? This cannot be undone.`))return;
    run(async modem=>{
        const result=await MM.removeMany(api,modem,paths,(done,deleted)=>notice(`Deleting messages: ${done}/${paths.length} processed (${deleted} deleted).`),()=>closed);
        notice(`Deleted ${result.deleted} of ${paths.length} messages.`);
        if(result.failures.length)throw new Error(`${result.failures.length} deletion(s) failed or were not confirmed. Check the refreshed list before retrying.\n${result.failures.map(f=>f.path.split('/').pop()+': '+f.error).join('\n')}`);
    });
}
$('sms-filter').addEventListener('change',changeSmsView);
$('sms-group').addEventListener('click',()=>{const b=$('sms-group');b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));changeSmsView();});
$('sms-delete-all').addEventListener('click',deleteAllSms);
$('sms-form').addEventListener('submit',e=>{e.preventDefault();const number=$('number').value.trim(),text=$('message').value;if(!/^\+?[0-9]{2,30}$/.test(number)){show('error','Enter a phone number containing digits and an optional leading +.');return;}if(!text.trim())return;if(!window.confirm(`Send this SMS to ${number}? Operator charges may apply.`))return;run(async path=>{const sms=await api.create(path,number,text);try{await api.send(sms);}catch(e){throw new Error(`SMS created but send did not complete successfully. Check message ${sms.split('/').pop()} before retrying; the network may already have accepted it. ${e.message||e}`);} $('message').value='';set('length','0 characters');notice('SMS send request completed. Delivery to the recipient is not guaranteed.');});});
$('message').addEventListener('input',()=>set('length',`${[...$('message').value].length} characters`));
$('ussd-form').addEventListener('submit',e=>{e.preventDefault();const text=$('ussd-input').value.trim(),state=snapshot?.ussd?.State;if(!text||![1,3].includes(state))return;const method=state===3?'Respond':'Initiate';run(async path=>{log('You: '+text);const reply=await api.ussd(path,method,text);$('ussd-input').value='';if(reply)log('Network: '+reply);});});
$('ussd-cancel').addEventListener('click',()=>run(async p=>{await api.ussd(p,'Cancel');log('Session cancelled.');}));$('ussd-clear').addEventListener('click',()=>{logs.delete(selected);renderLog();});
function maintainModem(action){
    if(busy||!available||!snapshot||!selected||closed||!MM.maintenanceAllowed(snapshot.modem.State,action))return;
    const name=MM.modemName(selected,snapshot.modem), radio=action==='radio';
    if(!window.confirm(`${radio?'Restart radio on':'Reboot'} ${name}? Active connections, SMS and USSD may be interrupted. If Cockpit uses this modem, reconnect via another interface if necessary.`))return;
    run(async path=>{
        notice(radio?'Restarting radio…':'Requesting modem reboot…');
        try{await cockpit.spawn(MM.maintenanceCommand(path,action),{superuser:'require',err:'message'});}
        catch(e){throw Error(`Maintenance did not report success. The command may still be running if the connection was interrupted. Check modem status and journalctl -u cockpit-modemmanager-maintenance-${path.split('/').pop()}. ${e?.message||e}`);}
        notice(radio?'Radio disable/enable completed. Waiting for network registration and NetworkManager reconnection.':'Modem reset request completed. The modem may disappear and return with a new index.');
    });
}
$('restart-radio').addEventListener('click',()=>maintainModem('radio'));
$('reboot-modem').addEventListener('click',()=>maintainModem('reboot'));
$('signal-on').addEventListener('click',()=>run(async p=>{await api.signal(p,5);notice('Extended signal polling set to 5 seconds.');}));$('signal-off').addEventListener('click',()=>run(async p=>{await api.signal(p,0);notice('Extended signal polling disabled.');}));
$('modems').addEventListener('change',()=>{select($('modems').value);refresh();});$('refresh').addEventListener('click',refresh);for(const b of document.querySelectorAll('.tab'))b.addEventListener('click',()=>selectTab(b.dataset.tab));
// Polling is the recovery path; signals also request an immediate refresh.
for(const match of [{interface:'org.freedesktop.DBus.ObjectManager'},{interface:iface.messaging}])client.subscribe(match,()=>{if(!busy&&!loading)refresh();else rerun=true;});
client.addEventListener('close',(_e,detail)=>{closed=true;available=false;generation++;clearTimeout(timer);$('content').hidden=true;show('empty','ModemManager connection closed. Reload this page after enabling administrative access or restarting the service.');error(detail?.problem||'D-Bus connection closed');controls();});
window.addEventListener('pagehide',()=>{closed=true;clearTimeout(timer);client.close();});controls();refresh();
