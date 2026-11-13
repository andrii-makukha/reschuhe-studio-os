"use client";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { glassRenderer, type GlassFrame } from './sole-renderer';

export interface PlateMaterial {state:number; shift:number; strength:number}
interface Pose {angle:number;paused:boolean;reduced:boolean;plates:PlateMaterial[]}
interface Controller {update:(pose:Pose)=>void}
export function SoleStage({angle,paused,reduced,plates,children}:{angle:number;paused:boolean;reduced:boolean;plates:PlateMaterial[];children:ReactNode}) {
  const host=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),controller=useRef<Controller|null>(null);
  const model=useRef<Pose>({angle,paused,reduced,plates});
  useLayoutEffect(()=>{model.current={angle,paused,reduced,plates};controller.current?.update(model.current);},[angle,paused,reduced,plates]);
  useEffect(()=>{
    const el=host.current!,surface=canvas.current!;
    let renderer:ReturnType<typeof glassRenderer>=null, tried=false,lost=false,onscreen=false,closed=false;
    let pose=model.current,frameId=0,last=0,width=1,height=1,first=true,entry=0,targetX=0,targetY=0;
    const frame:GlassFrame={time:0,angle:pose.angle,x:0,y:0,states:new Float32Array(30),offsets:new Float32Array(60),strength:new Float32Array(30)};
    function stop(){cancelAnimationFrame(frameId);frameId=0;last=0;}
    function resize(){
      const r=el.getBoundingClientRect(),density=Math.min(window.devicePixelRatio||1,1.6,1320/Math.max(1,r.width));
      width=Math.max(1,Math.round(r.width*density));height=Math.max(1,Math.round(r.height*density));
      schedule();
    }
    function draw(now:number){
      frameId=0;if(closed||!onscreen||document.hidden)return;
      if(!tried&&!lost){tried=true;renderer=glassRenderer(surface);}
      const moving=!pose.paused&&!pose.reduced;
      const dt=last?Math.min(.05,(now-last)/1000):0;last=now;
      if(moving){frame.time+=dt;entry=Math.min(1,entry+dt/1.05);}
      const mix=moving?1-Math.exp(-dt/.15):1;
      if(pose.reduced){frame.x=0;frame.y=0;}
      if(moving){frame.x+=(targetX-frame.x)*mix;frame.y+=(targetY-frame.y)*mix;}
      frame.angle+=(pose.angle-frame.angle)*mix;
      if(Math.abs(frame.angle-pose.angle)<.001)frame.angle=pose.angle;
      for(let i=0;i<30;i++){
        const material=pose.plates[i]!,wave=moving?(1-entry)**3:0;
        const shift=material.shift+(i-14.5)*1.04*wave;
        const weight=first?1:mix, strength=frame.strength[i]!, dx=frame.offsets[i*2]!, dy=frame.offsets[i*2+1]!;
        frame.states[i]=material.state;frame.strength[i]=strength+(material.strength-strength)*weight;
        frame.offsets[i*2]=dx+(shift-dx)*weight;
        frame.offsets[i*2+1]=dy+(-shift*.36-dy)*weight;
      }
      first=false;el.style.setProperty('--sole-x',frame.x.toFixed(3));el.style.setProperty('--sole-y',frame.y.toFixed(3));
      el.style.setProperty('--sole-lift',(Math.sin(frame.time*.62)*3+frame.y*2).toFixed(2)+'px');
      if(renderer){renderer.draw(frame,width,height);el.dataset.renderer='mesh';}
      else el.dataset.renderer='plates';
      if(moving)frameId=requestAnimationFrame(draw);else last=0;
    }
    function schedule(){if(!closed&&onscreen&&!document.hidden&&!frameId)frameId=requestAnimationFrame(draw);}
    const control={update(next:Pose){const wasMoving=!pose.reduced&&!pose.paused;pose=next;
      if(next.reduced||next.paused){stop();entry=1;}else if(!wasMoving)last=0;schedule();}};
    controller.current=control;
    function point(event:PointerEvent){
      if(pose.paused||pose.reduced||event.pointerType==='touch')return;
      const rect=el.getBoundingClientRect();
      targetX=Math.max(-1,Math.min(1,2*(event.clientX-rect.left)/rect.width-1));
      targetY=Math.max(-1,Math.min(1,2*(event.clientY-rect.top)/rect.height-1));schedule();
    }
    function center(){targetX=0;targetY=0;schedule();}
    function visibility(){if(document.hidden||!onscreen)stop();else schedule();}
    function onLost(event:Event){event.preventDefault();lost=true;renderer=null;el.dataset.renderer='plates';schedule();}
    function onRestored(){lost=false;tried=false;schedule();}
    const io=new IntersectionObserver(([item])=>{onscreen=!!item?.isIntersecting;visibility();});
    const size=new ResizeObserver(resize);io.observe(el);size.observe(el);resize();
    el.addEventListener('pointermove',point);el.addEventListener('pointerleave',center);
    surface.addEventListener('webglcontextlost',onLost);surface.addEventListener('webglcontextrestored',onRestored);
    document.addEventListener('visibilitychange',visibility);
    return()=>{closed=true;stop();io.disconnect();size.disconnect();controller.current=null;renderer?.dispose();
      el.removeEventListener('pointermove',point);el.removeEventListener('pointerleave',center);
      document.removeEventListener('visibilitychange',visibility);surface.removeEventListener('webglcontextlost',onLost);surface.removeEventListener('webglcontextrestored',onRestored);};
  },[]);
  return <div className="atelier-optic" ref={host}><div className="atelier-ground" aria-hidden="true"/>
    {children}<canvas ref={canvas} className="atelier-sole-canvas" aria-hidden="true"/></div>;
}
