'use strict';
const {test}=require('node:test');const assert=require('node:assert/strict');const MM=require('../ui/modem.js');
test('nested variants and tuple decoding',()=>assert.deepEqual(MM.unwrap({Lte:{t:'a{sv}',v:{rsrp:{t:'d',v:-87.5}}},SignalQuality:{t:'(ub)',v:[78,true]}}),{Lte:{rsrp:-87.5},SignalQuality:[78,true]}));
test('modem states and technology bits',()=>{assert.equal(MM.state(11),'Connected');assert.equal(MM.technology(1<<14),'LTE');assert.equal(MM.technology((1<<14)|(1<<15)),'LTE / 5G NR');assert.equal(MM.portType(6),'MBIM');assert.equal(MM.ussdState(3),'Waiting for reply');assert.equal(MM.smsState(5),'Sent');});
test('modem discovery ignores other interfaces',()=>{const p=MM.root+'/Modems/';assert.deepEqual(MM.modems({[p+10]:{[MM.iface.modem]:{}},[p+2]:{[MM.iface.modem]:{}},x:{[MM.iface.sms]:{}}}),[p+2,p+10]);});
test('radio metrics reject invalid sentinels',()=>assert.deepEqual(MM.radio({Lte:{rsrp:-87.55,snr:18,rssi:-Number.MAX_VALUE},Nr5g:{rsrq:NaN}}),[['LTE RSRP','-87.5 dBm'],['LTE SNR','18 dB']]));
test('SMS uses typed variants and preserves exact text',async()=>{const calls=[];const a=MM.adapter({call:async(...args)=>{calls.push(args);return ['/sms/7'];}});const path=await a.create('/modem/0','+31123456789',"Hello, '世界'\n<test>");await a.send(path);await a.remove('/modem/0',path);assert.deepEqual(calls[0].slice(0,4),['/modem/0',MM.iface.messaging,'Create',[{number:{t:'s',v:'+31123456789'},text:{t:'s',v:"Hello, '世界'\n<test>"}}]]);assert.equal(calls[0][4].type,'a{sv}');assert.deepEqual(calls[1].slice(0,4),['/sms/7',MM.iface.sms,'Send',[]]);assert.deepEqual(calls[2].slice(0,4),['/modem/0',MM.iface.messaging,'Delete',['/sms/7']]);});
test('USSD methods and signal setup',async()=>{const calls=[];const a=MM.adapter({call:async(...args)=>{calls.push(args);return ['Reply'];}});assert.equal(await a.ussd('/m','Initiate','*100#'),'Reply');await a.ussd('/m','Respond','1');await a.ussd('/m','Cancel');await a.signal('/m',5);assert.deepEqual(calls.map(c=>[c[2],c[3],c[4].type]),[['Initiate',['*100#'],'s'],['Respond',['1'],'s'],['Cancel',[],''],['Setup',[5],'u']]);});
test('D-Bus errors propagate without automatic retry',async()=>{let n=0;const a=MM.adapter({call:async()=>{n++;throw Error('Network failed');}});await assert.rejects(a.send('/sms/1'),/Network failed/);assert.equal(n,1);});
test('SMS direction prefers PDU type and falls back to state',()=>{
    for(const p of [1,3,32,35])assert.equal(MM.smsDirection({PduType:p,State:1}),'incoming');
    for(const p of [2,33,34])assert.equal(MM.smsDirection({PduType:p,State:3}),'outgoing');
    for(const state of [2,3])assert.equal(MM.smsDirection({State:state}),'incoming');
    for(const state of [1,4,5])assert.equal(MM.smsDirection({State:state}),'outgoing');
    assert.equal(MM.smsDirection({State:0}),'unknown');
});
test('SMS filters and groups preserve order and counts',()=>{
    const messages=[['/s/3',{Number:'Carrier',State:3}],['/s/2',{Number:'+31123',State:5}],['/s/1',{Number:'Carrier',State:3}],['/s/0',{State:0}]];
    const view=MM.smsView(messages,'all',true);
    assert.deepEqual(view.counts,{all:4,incoming:2,outgoing:1,unknown:1});
    assert.deepEqual(view.groups,[['Carrier',[messages[0],messages[2]]],['+31123',[messages[1]]],['',[messages[3]]]]);
    assert.deepEqual(MM.smsView(messages,'outgoing',false).groups,[['',[messages[1]]]]);
    assert.deepEqual(MM.smsView(messages,'incoming',true).groups,[['Carrier',[messages[0],messages[2]]]]);
});
test('bulk deletion is sequential, modem-scoped, deduplicated and reports failures',async()=>{
    const calls=[],progress=[];let active=0;
    const api={remove:async(m,p)=>{assert.equal(++active,1);calls.push([m,p]);await Promise.resolve();active--;if(p==='/s/2')throw Error('failed');}};
    const result=await MM.removeMany(api,'/m/0',['/s/1','/s/2','/s/1','/s/3'],(a,d)=>progress.push([a,d]));
    assert.deepEqual(calls,[['/m/0','/s/1'],['/m/0','/s/2'],['/m/0','/s/3']]);
    assert.deepEqual(progress,[[1,1],[2,1],[3,2]]);
    assert.deepEqual(result,{deleted:2,attempted:3,failures:[{path:'/s/2',error:'failed'}]});
    assert.equal((await MM.removeMany(api,'/m/0',['/s/4'],()=>{},()=>true)).attempted,0);
});

test('maintenance actions target only the selected modem and use detached host jobs',()=>{
    const path=MM.root+'/Modem/7';
    const radio=MM.maintenanceCommand(path,'radio'), reboot=MM.maintenanceCommand(path,'reboot');
    assert.deepEqual(radio.slice(0,7),['systemd-run','--wait','--collect','--service-type=exec','--property=RuntimeMaxSec=200s','--unit=cockpit-modemmanager-maintenance-7','--']);
    assert.deepEqual(radio.slice(7,9),['/bin/sh','-c']);
    assert.match(radio[9],/--disable; then sleep 2; exec .* --enable; else sleep 2; .* --enable; exit 1/);
    assert.ok(!radio[9].includes('--reset'));
    assert.deepEqual(reboot.slice(7),['/usr/bin/mmcli','--modem='+path,'--timeout=90','--reset']);
    assert.throws(()=>MM.maintenanceCommand(path+'; echo nope','radio'),/Invalid modem path/);
    assert.throws(()=>MM.maintenanceCommand(path,'factory-reset'),/Invalid maintenance action/);
    assert.equal(MM.maintenanceAllowed(3,'radio'),false);
    assert.equal(MM.maintenanceAllowed(11,'radio'),true);
    assert.equal(MM.maintenanceAllowed(3,'reboot'),true);
    assert.equal(MM.maintenanceAllowed(5,'reboot'),false);
});
