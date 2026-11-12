// Read-only example from the approved November comparison. Amounts are integer cents.
// Each row is one priced service in a ready order; unfinished work is excluded.
export const serviceKeys=['clean','coat','tone','leather'] as const;
export type Service=typeof serviceKeys[number];
export type Channel='all'|'private'|'club';
type Line=[week:0|1,channel:Exclude<Channel,'all'>,service:Service,net:number,base:number,labor?:number,material?:number,review?:number];
const lines:Line[]=[
 [0,'private','clean',4000,2100],[0,'private','coat',1400,400],
 [0,'private','clean',6000,4200],[0,'private','coat',3000,1200],
 [0,'private','clean',2000,1000],[0,'private','coat',1200,400],[0,'private','leather',3000,800],
 [1,'private','clean',11200,5800,300,70,120],[1,'private','clean',4400,2100],[1,'private','coat',2000,700],
 [1,'club','clean',12000,5400],[1,'club','coat',7200,3000,450,180,120],
 [1,'private','tone',5500,2600,1500,550,300],[1,'private','coat',2300,900,200,60,60],
 [1,'private','clean',4800,2200],[1,'club','clean',24000,10100],[1,'club','coat',12000,4300,600,240,240],
];
export function week(when:0|1,channel:Channel,service?:Service){
 let net=0,base=0,labor=0,material=0,review=0;
 for(const [w,c,s,n,b,l=0,m=0,r=0] of lines)if(w===when&&(channel==='all'||channel===c)&&(!service||s===service)){
   net+=n;base+=b;labor+=l;material+=m;review+=r;
 }
 const rework=labor+material+review,margin=net-base-rework;
 return {net,base,labor,material,review,rework,margin,rate:net?margin/net:null};
}
