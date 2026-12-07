'use strict';
// ModemManager D-Bus adapter. No shell, serial port or external service.
const MM = (() => {
    const service = 'org.freedesktop.ModemManager1';
    const root = '/org/freedesktop/ModemManager1';
    const iface = { modem: service+'.Modem', gpp: service+'.Modem.Modem3gpp',
        signal: service+'.Modem.Signal', messaging: service+'.Modem.Messaging',
        ussd: service+'.Modem.Modem3gpp.Ussd', sms: service+'.Sms', sim: service+'.Sim', bearer: service+'.Bearer' };
    function unwrap(v) {
        if (Array.isArray(v)) return v.map(unwrap);
        if (v !== null && typeof v === 'object') {
            if (typeof v.t === 'string' && Object.hasOwn(v,'v')) return unwrap(v.v);
            return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,unwrap(x)]));
        }
        return v;
    }
    function label(value, names) { return value == null ? 'Unknown' : (names[value] ?? `Unknown (${value})`); }
    const state = v=>label(v, {'-1':'Failed',0:'Unknown',1:'Initializing',2:'Locked',3:'Disabled',4:'Disabling',5:'Enabling',6:'Enabled',7:'Searching',8:'Registered',9:'Disconnecting',10:'Connecting',11:'Connected'});
    const registration = v=>label(v,['Idle','Home network','Searching','Denied','Unknown','Roaming','Home (SMS only)','Roaming (SMS only)','Emergency only','Home (CSFB not preferred)','Roaming (CSFB not preferred)','Attached RLOS']);
    const ussdState = v=>label(v,['Unknown','Idle','Active','Waiting for reply']);
    const smsState = v=>label(v,['Unknown','Stored / unsent','Receiving','Received','Sending','Sent']);
    function smsDirection(sms) {
        if ([1,3,32,35].includes(sms.PduType)) return 'incoming';
        if ([2,33,34].includes(sms.PduType)) return 'outgoing';
        if ([2,3].includes(sms.State)) return 'incoming';
        if ([1,4,5].includes(sms.State)) return 'outgoing';
        return 'unknown';
    }
    function smsView(messages, filter, grouped) {
        const counts = {all: messages.length, incoming: 0, outgoing: 0, unknown: 0};
        const groups = new Map();
        for (const entry of messages) {
            const sms = entry[1], direction = smsDirection(sms);
            counts[direction]++;
            if (filter !== 'all' && filter !== direction) continue;
            const key = grouped ? (sms.Number || '') : '';
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(entry);
        }
        return {counts, groups: [...groups]};
    }
    async function removeMany(api, modem, paths, onProgress = () => {}, stopped = () => false) {
        let deleted = 0, attempted = 0;
        const failures = [];
        for (const path of new Set(paths)) {
            if (stopped()) break;
            try { await api.remove(modem, path); deleted++; }
            catch (e) { failures.push({path, error: e?.message || String(e)}); }
            attempted++;
            onProgress(attempted, deleted);
        }
        return {deleted, attempted, failures};
    }
    const portType = v=>label(v,['Unknown','Network','AT','QCDM','GPS','QMI','MBIM','Audio','Ignored','XMMRPC']);
    function technology(mask) {
        const names=['POTS','GSM','GSM compact','GPRS','EDGE','UMTS','HSDPA','HSUPA','HSPA','HSPA+','1xRTT','EVDO0','EVDOA','EVDOB','LTE','5G NR','LTE Cat-M','NB-IoT'];
        return names.filter((_,i)=>(mask & (1<<i)) !== 0).join(' / ') || 'Unknown';
    }
    function modemName(path, m) { return [m.Manufacturer,m.Model].filter(Boolean).join(' ') + ` · Modem ${path.split('/').pop()}`; }
    function modems(objects) { return Object.keys(objects).filter(p=>objects[p][iface.modem]).sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})); }
    function radio(signal) {
        const units={rssi:'dBm',rsrp:'dBm',rsrq:'dB',snr:'dB',sinr:'dB',rscp:'dBm',ecio:'dB','error-rate':'%','io':'dBm'};
        return ['Lte','Nr5g','Umts','Gsm','Cdma','Evdo'].flatMap(tech=>Object.entries(signal?.[tech]||{}).filter(([,v])=>typeof v==='number' && Number.isFinite(v) && Math.abs(v)<1e6).map(([k,v])=>[`${tech==='Nr5g'?'5G NR':tech.toUpperCase()} ${k.toUpperCase()}`,`${Number(v.toFixed(1))} ${units[k]||''}`.trim()]));
    }
    // A transient host service survives loss of the Cockpit transport.
    function maintenanceCommand(path, action) {
        if (typeof path !== 'string' || !/^\/org\/freedesktop\/ModemManager1\/Modem\/[0-9]+$/.test(path)) throw Error('Invalid modem path');
        if (!['radio','reboot'].includes(action)) throw Error('Invalid maintenance action');
        const unit = 'cockpit-modemmanager-maintenance-' + path.split('/').pop();
        const base = ['systemd-run','--wait','--collect','--service-type=exec','--property=RuntimeMaxSec=200s','--unit='+unit,'--'];
        const modem = '--modem='+path;
        if (action === 'reboot') return [...base,'/usr/bin/mmcli',modem,'--timeout=90','--reset'];
        // Only the validated numeric object path is interpolated. No user-supplied shell text.
        const command = '/usr/bin/mmcli '+modem+' --timeout=90';
        // Attempt to restore the radio even if disabling reports an error.
        return [...base,'/bin/sh','-c',`if ${command} --disable; then sleep 2; exec ${command} --enable; else sleep 2; ${command} --enable; exit 1; fi`];
    }
    function maintenanceAllowed(state, action) {
        return action === 'radio' ? [6,7,8,11].includes(state) : action === 'reboot' && [-1,2,3,6,7,8,11].includes(state);
    }
    function adapter(client) {
        const call=(path,i,m,args=[],type='',timeout=15000)=>client.call(path,i,m,args,{type,timeout});
        const getAll=async(path,i)=>unwrap((await call(path,'org.freedesktop.DBus.Properties','GetAll',[i],'s'))[0]);
        return {
            objects: async()=>unwrap((await call(root,'org.freedesktop.DBus.ObjectManager','GetManagedObjects'))[0]),
            getAll,
            list: async(path)=>(await call(path,iface.messaging,'List'))[0],
            signal: (path,rate)=>call(path,iface.signal,'Setup',[rate],'u'),
            create: async(path,number,text)=>(await call(path,iface.messaging,'Create',[{number:{t:'s',v:number},text:{t:'s',v:text}}],'a{sv}',30000))[0],
            send: path=>call(path,iface.sms,'Send',[],'',90000),
            remove: (path,sms)=>call(path,iface.messaging,'Delete',[sms],'o',30000),
            ussd: async(path,method,text)=> (await call(path,iface.ussd,method,method==='Cancel'?[]:[text],method==='Cancel'?'':'s',120000))[0]
        };
    }
    return {service,root,iface,unwrap,state,registration,ussdState,smsState,smsDirection,smsView,removeMany,portType,technology,modemName,modems,radio,maintenanceCommand,maintenanceAllowed,adapter};
})();
if(typeof module!=='undefined') module.exports=MM;
