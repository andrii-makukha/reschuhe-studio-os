import 'server-only';
import { createServer } from 'node:https';
import type { TLSSocket } from 'node:tls';
import type { DataSettings } from '../config/data-settings';
import { openReadonlyAccessDatabase } from '../database/access-database';
import { cameraEmployee } from './camera-registry';

// Deliberately independent from the staff web server. Starting a listener is an explicit deployment step.
export function createCameraStatusServer(settings:DataSettings,identity:{key:Buffer;cert:Buffer;ca:Buffer}) {
  return createServer({...identity,minVersion:'TLSv1.3',requestCert:true,rejectUnauthorized:true},(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(req.method!=='GET'||req.url!=='/camera/status'){res.writeHead(404).end();return;}
    const socket=req.socket as TLSSocket;
    const peer=socket.getPeerX509Certificate();
    if(!socket.authorized||!peer){res.writeHead(403).end();return;}
    try {
      const db=openReadonlyAccessDatabase(settings);
      try {
        if(!cameraEmployee(db.sqlite,peer,Date.now())){res.writeHead(403).end();return;}
        res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({paired:true}));
      }finally{db.close();}
    }catch{res.writeHead(503).end();}
  });
}
