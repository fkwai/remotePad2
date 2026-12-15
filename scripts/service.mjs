import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile),root=process.env.REMOTEPAD2_APP_ROOT||fileURLToPath(new URL('../',import.meta.url));
const label='cc.remotepad2.dev',domain='gui/'+process.getuid(),job=domain+'/'+label;
const plist=path.join(os.homedir(),'Library/LaunchAgents',label+'.plist');
const logs=path.join(os.homedir(),'.remotepad2/run');
const node=process.execPath;
const command=process.argv[2]||'status';
const loaded=async()=>{try{await run('launchctl',['print',job]);return true;}catch{return false;}};
const unload=async()=>{
 if(!await loaded())return;
 await run('launchctl',['bootout',job]);
 for(let n=0;n<100;n++){if(!await loaded())return;await new Promise(r=>setTimeout(r,100));}
 throw new Error('launchd has not finished unloading the service.');
};
const load=async()=>{if(!await loaded())await run('launchctl',['bootstrap',domain,plist]);};
const xml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
if(process.platform!=='darwin')throw new Error('This service uses macOS launchd.');
if(command==='install'){
 await mkdir(path.dirname(plist),{recursive:true});await mkdir(logs,{recursive:true,mode:0o700});
 const envPath=[path.dirname(node),path.join(os.homedir(),'.local/bin'),'/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin'].join(':');
 const args=[node,'--import','tsx','src/service.ts'];
 const doc=`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map(s=>'<string>'+xml(s)+'</string>').join('')}</array>
<key>WorkingDirectory</key><string>${xml(path.join(root,'apps/server'))}</string>
<key>EnvironmentVariables</key><dict><key>HOME</key><string>${xml(os.homedir())}</string><key>PATH</key><string>${xml(envPath)}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>${xml(path.join(logs,'service.log'))}</string>
<key>StandardErrorPath</key><string>${xml(path.join(logs,'service-error.log'))}</string>
</dict></plist>\n`;
 await writeFile(plist,doc,{mode:0o600});await run('plutil',['-lint',plist]);await unload();await load();console.log('Installed: '+plist);
}else if(command==='start'){await load();}
else if(command==='stop'){await unload();console.log('Gateway stopped; existing backend shells remain alive.');}
else if(command==='restart'){await unload();await load();}
else if(command==='restart-backend'){
 await unload();
 await run(node,['--import','tsx','src/lane-cli.ts','stop','dev'],{cwd:path.join(root,'apps/server')}).catch(()=>{});
 let meta={};try{meta=JSON.parse(await readFile(path.join(logs,'dev.json'),'utf8'));}catch{}
 if(meta.pid){
  for(let n=0;n<100;n++){
   let alive=true;try{process.kill(meta.pid,0);}catch{alive=false;}
   if(!alive)break;if(n===99)throw new Error('Backend has not stopped; service left stopped.');
   await new Promise(r=>setTimeout(r,100));
  }
 }
 await load();console.log('Restart requested; local backend shells ended.');
}else if(command==='status'){
 try{console.log((await run('launchctl',['print',job])).stdout);}catch{console.log('Service not loaded.');}
}else throw new Error('Usage: pnpm service install|start|stop|status|restart|restart-backend');
