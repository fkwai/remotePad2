import type {SessionInfo,SshProgress} from '@remotepad2/protocol';
import {localFetch} from './base';
import {localChannel} from './channel';

// Explicit recovery only: loading the page or a user action, never an idle poll.
export class RemoteConnection {
  private pending?:Promise<void>;
  constructor(private target:string,private report:(message:string)=>void,private terminal:(session:SessionInfo,activate:boolean)=>void){}
  ensure():Promise<void>{
    if(!this.target)return Promise.resolve();
    if(this.pending)return this.pending;
    this.pending=this.connect().finally(()=>{this.pending=undefined;});
    return this.pending;
  }
  private async request(path:string,body?:object):Promise<SshProgress>{
    const response=await localFetch(path,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
    const state=await response.json();if(!response.ok)throw new Error(state.error||'Could not contact the local SSH service.');return state;
  }
  private async connect(){
    const route='/api/ssh/'+encodeURIComponent(this.target);
    this.report('Checking SSH connection to '+this.target+'…');
    let state=await this.request(route+'/status');
    if(state.connected && !state.outdated){
      let healthy=false;
      try{healthy=(await localFetch(route+'/proxy/health',{signal:AbortSignal.timeout(6000)})).ok;}catch{}
      if(healthy){if(state.terminal?.alive)this.terminal(state.terminal,false);return;}
      // Drop only the broken forwarding, keeping the remote worker and PTYs.
      await this.request('/api/ssh/disconnect',{host:this.target});
    } else if (state.connected && state.outdated) {
      this.report('Updating remote backend on '+this.target+'…');
      await this.request('/api/ssh/disconnect',{host:this.target});
    }
    state=await this.request('/api/ssh/connect',{host:this.target});
    if(state.terminal?.alive)this.terminal(state.terminal,!state.connected);
    const deadline=Date.now()+240000;
    while(!state.connected){
      if(state.phase==='Failed'||state.phase==='Disconnected')throw new Error(state.error||'SSH connection failed. See the connection terminal.');
      if(Date.now()>deadline)throw new Error('SSH connection timed out. Retry Refresh workspace.');
      const elapsed=Math.floor((Date.now()-(state.startedAt||Date.now()))/1000);
      this.report('Connecting to '+this.target+' · '+(state.phase||'Preparing connection')+' · '+elapsed+'s');
      state=await new Promise<SshProgress>((resolve,reject)=>{
        let settled=false;
        const finish=(next:SshProgress)=>{if(settled)return;settled=true;off();clearTimeout(tick);resolve(next);};
        const off=localChannel.on(event=>{if(event.type==='ssh.status'&&event.host===this.target)finish(event.status);});
        const tick=window.setTimeout(()=>{
          void this.request(route+'/status').then(finish,err=>{settled=true;off();reject(err);});
        },750);
      });
    }
    this.report('Connected to '+this.target);
  }
}
