import {createGateway,type Channel} from './gateway.ts';
import {laneAlive,laneStatuses,socketFor,startLane,waitForLane} from './lanes.ts';

const port=Number(process.env.REMOTEPAD2_GATEWAY_PORT||6020);
const primary:Channel=(process.env.REMOTEPAD2_CHANNEL==='main'||process.env.REMOTEPAD2_CHANNEL==='nightly')?process.env.REMOTEPAD2_CHANNEL:'dev';
if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid gateway port.');
let stopping=false,checking=false;
const server=createGateway({socket:socketFor,statuses:()=>laneStatuses(port),start:channel=>startLane(channel,port)});
const ensurePrimary=async()=>{
 if(stopping||checking)return;checking=true;
 try{if(!await laneAlive(primary,port)){await startLane(primary,port);await waitForLane(primary);}}
 catch(error){console.error(`RemotePad ${primary} startup:`,(error as Error).message);}
 finally{checking=false;}
};
server.on('error',error=>{console.error(error);process.exit(1);});
server.listen(port,'127.0.0.1',()=>{console.log(`RemotePad service: http://127.0.0.1:${port}/${primary}/`);void ensurePrimary();});
const timer=setInterval(()=>void ensurePrimary(),15000);
// Restarting the gateway must not end backend-owned terminals.
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{stopping=true;clearInterval(timer);server.close();process.exit(0);});
