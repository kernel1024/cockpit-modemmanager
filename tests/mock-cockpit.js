// Test fixture only. Never installed or connected to a real modem.
(() => {
    const base='org.freedesktop.ModemManager1', root='/org/freedesktop/ModemManager1';
    const modem=root+'/Modem/0', modem2=root+'/Modem/1', sim=root+'/SIM/0', bearer=root+'/Bearer/0', first=root+'/SMS/0';
    const mi=base+'.Modem', msg=mi+'.Messaging', us=mi+'.Modem3gpp.Ussd', sig=mi+'.Signal', sm=base+'.Sms';
    const objects={
        [modem]:{[mi]:{Manufacturer:'Fibocom',Model:'L860-GL',State:11,AccessTechnologies:16384,SignalQuality:[78,true],PrimaryPort:'cdc-wdm0',Ports:[['cdc-wdm0',6],['wwan0',1]],Sim:sim,Bearers:[bearer],CurrentBands:[33]},[mi+'.Modem3gpp']:{OperatorName:'Test Mobile',OperatorCode:'00101',RegistrationState:1},[sig]:{Rate:0,Lte:{rsrp:-87,rsrq:-10,snr:18,rssi:-61}},[msg]:{Messages:[first]},[us]:{State:1,NetworkRequest:'',NetworkNotification:''}},
        [modem2]:{[mi]:{Manufacturer:'Quectel',Model:'Test modem',State:8,AccessTechnologies:16384,SignalQuality:[45,false],Sim:'/',Bearers:[]}},
        [sim]:{[base+'.Sim']:{OperatorName:'Test SIM'}},[bearer]:{[base+'.Bearer']:{Connected:true,Interface:'wwan0',Properties:{apn:'internet'},Ip4Config:{address:'192.0.2.10'}}},[first]:{[sm]:{State:3,Number:'Test Mobile',Text:'Welcome! <img src=x onerror=alert(1)>',Timestamp:'2026-01-01T10:00:00Z'}}};
    let next=1;window.mockCalls=[];window.mockObjects=objects;
    function variants(o){return Object.fromEntries(Object.entries(o).map(([k,v])=>[k,{t:typeof v==='string'?'s':typeof v==='number'?'i':'test',v}]));}
    window.mockMaintenance=[];
    window.cockpit={spawn:async(args,options)=>{window.mockMaintenance.push({args,options});if(window.mockMaintenanceFailure)throw Error('Simulated maintenance failure');return '';},dbus:()=>({subscribe:()=>({remove(){}}),addEventListener(){},close(){},async call(path,i,method,args){window.mockCalls.push({path,i,method,args});if(window.mockFailure)throw Error('Simulated D-Bus failure');
        if(method==='GetManagedObjects')return [Object.fromEntries(Object.entries(objects).map(([p,ifs])=>[p,Object.fromEntries(Object.entries(ifs).map(([k,v])=>[k,variants(v)]))]))];
        if(method==='GetAll')return [variants(objects[path][args[0]])];
        if(method==='List')return [objects[path][msg].Messages];
        if(method==='Setup'){objects[path][sig].Rate=args[0];return [];}
        if(method==='Create'){const p=root+'/SMS/'+next++;objects[p]={[sm]:{State:1,Number:args[0].number.v,Text:args[0].text.v}};objects[path][msg].Messages.push(p);return [p];}
        if(method==='Send'){objects[path][sm].State=5;return [];}
        if(method==='Delete'){objects[path][msg].Messages=objects[path][msg].Messages.filter(p=>p!==args[0]);delete objects[args[0]];return [];}
        if(method==='Initiate'){objects[path][us].State=3;return ['Test menu\n1. Account details'];}
        if(method==='Respond'){objects[path][us].State=1;return ['Test response'];}
        if(method==='Cancel'){objects[path][us].State=1;return [];}
        throw Error('Unexpected method '+method);
    }})};
})();
