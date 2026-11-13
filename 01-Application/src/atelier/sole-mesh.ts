// Cross sections follow the heel, waist, ball and toe profile of the approved Atelier sole.
type Vec3=[number,number,number];
type Vertex={position:Vec3;normal:Vec3;u:number;v:number;plate:number;top:number};
const widths:Vec3[]=[]; // (u, half-width, tangent)
const outline=[[0,0],[.055,.68],[.13,.89],[.22,.92],[.32,.79],[.42,.69],[.51,.75],[.65,1.07],[.75,1.18],[.82,1.14],[.91,.94],[.968,.6],[1,0]] as const;
for(let i=0;i<outline.length;i++){
  const p=outline[i]!,prev=outline[Math.max(0,i-1)]!,next=outline[Math.min(outline.length-1,i+1)]!;
  widths.push([p[0],p[1],(next[1]-prev[1])/(next[0]-prev[0])]);
}
function width(u:number){
  u=Math.max(0,Math.min(1,u));let i=1;
  while(i<widths.length-1&&u>widths[i]![0])i++;
  const [x,a,da]=widths[i-1]!,[y,b,db]=widths[i]!,span=y-x,t=(u-x)/span;
  if(i===1)return b*Math.sqrt(t);
  if(i===widths.length-1)return a*Math.sqrt(1-t);
  return (2*t**3-3*t*t+1)*a+(t**3-2*t*t+t)*da*span+(-2*t**3+3*t*t)*b+(t**3-t*t)*db*span;
}
function surface(u:number,v:number,top:boolean):Vec3{
  const pi=Math.PI,x=(u-.5)*454,mid=15*Math.sin(u*pi*1.85-.2)+10*Math.sin(u*pi);
  const y=mid+v*width(u)*83*(1+.13*v*Math.cos(u*pi*2.5));
  const arch=24*Math.exp(-(((u-.39)/.17)**2))*(.62-.38*v);
  const base=arch+26*Math.max(0,(u-.74)/.26)**2+11*Math.exp(-u*8)+5*Math.cos(u*pi*2);
  return [x,y,base+(top?24+12*(1-v*v)+8*(1-u)+3.3*Math.sin(v*5+u*5)*(1-v*v):0)];
}
const minus=(a:Vec3,b:Vec3):Vec3=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
function unit(a:Vec3):Vec3{const n=Math.hypot(...a)||1;return [a[0]/n,a[1]/n,a[2]/n];}
const cross=(a:Vec3,b:Vec3):Vec3=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
let cached:Float32Array|undefined;
export function soleMesh():Float32Array{
  if(cached)return cached;
  const numbers:number[]=[];
  function vertex(plate:number,u:number,v:number,layer:'floor'|'edge'|'top'):Vertex{
    const top=layer==='top',inset=top?.00095:layer==='edge'?.00035:0;
    const position=surface(u+inset*Math.sign((plate+.5)/30-u),v,layer!=='floor');
    if(layer==='edge')position[2]-=1.5;
    const normal:Vec3=top?unit(cross(minus(surface(u+.0002,v,true),surface(u-.0002,v,true)),minus(surface(u,v+.0002,true),surface(u,v-.0002,true)))):[0,0,1];
    return {position,normal,u,v,plate,top:top?1:0};
  }
  function quad(a:Vertex,b:Vertex,c:Vertex,d:Vertex,normal?:Vec3){
    for(const p of [a,b,c,a,c,d])numbers.push(...p.position,...(normal??p.normal),p.u,p.v,p.plate,p.top);
  }
  for(let plate=0;plate<30;plate++){
    const left=(plate+.075)/30,right=(plate+.935)/30,segments=22;
    for(let j=0;j<segments;j++){
      const v=-1+2*j/segments,w=-1+2*(j+1)/segments;
      quad(vertex(plate,left,v,'top'),vertex(plate,right,v,'top'),vertex(plate,right,w,'top'),vertex(plate,left,w,'top'));
      for(const u of [left,right]){
        const normal=unit([u===left?-1:1,.13*(v+w),.1]);
        const a=vertex(plate,u,v,'edge'),b=vertex(plate,u,w,'edge');
        quad(vertex(plate,u,v,'top'),vertex(plate,u,w,'top'),b,a,unit([normal[0],normal[1],.8]));
        quad(a,b,vertex(plate,u,w,'floor'),vertex(plate,u,v,'floor'),normal);
      }
    }
    for(const v of [-1,1]){
      const a=vertex(plate,left,v,'top'),b=vertex(plate,right,v,'top'),c=vertex(plate,right,v,'floor'),d=vertex(plate,left,v,'floor');
      quad(a,b,c,d,unit(cross(minus(b.position,a.position),minus(d.position,a.position))));
    }
  }
  cached=new Float32Array(numbers);return cached;
}
