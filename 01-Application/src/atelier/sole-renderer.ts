import { soleMesh } from './sole-mesh';
import { soleVertex, soleFragment } from './sole-shaders';

export interface GlassFrame {time:number;angle:number;x:number;y:number;states:Float32Array;offsets:Float32Array;strength:Float32Array}
export function glassRenderer(canvas:HTMLCanvasElement) {
  const gl=canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,powerPreference:'low-power'});
  if(!gl)return null;
  const shaders:WebGLShader[]=[],program=gl.createProgram(),buffer=gl.createBuffer();
  function dispose(){
    gl!.deleteBuffer(buffer);gl!.deleteProgram(program);for(const shader of shaders)gl!.deleteShader(shader);
  }
  if(!program||!buffer){dispose();return null;}
  try{
    for(const [type,source] of [[gl.VERTEX_SHADER,soleVertex],[gl.FRAGMENT_SHADER,soleFragment]] as const){
      const shader=gl.createShader(type);if(!shader)throw Error('Shader unavailable');
      shaders.push(shader);gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error('Glass shading unavailable');
      gl.attachShader(program,shader);
    }
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Glass program unavailable');
    gl.useProgram(program);const vertices=soleMesh();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
    for(const [name,size,offset] of [['aPos',3,0],['aNormal',3,3],['aMark',4,6]] as const){
      const attr=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,size,gl.FLOAT,false,40,offset*4);
    }
    const loc=(name:string)=>gl.getUniformLocation(program,name);
    const time=loc('clock'),angle=loc('angle'),x=loc('px'),y=loc('py'),viewport=loc('viewport'),states=loc('states[0]'),offsets=loc('offset[0]'),strength=loc('strength[0]');
    gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);
    return {dispose,draw(frame:GlassFrame,width:number,height:number){
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
      gl.viewport(0,0,width,height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniform2f(viewport,width,height);gl.uniform1f(time,frame.time);gl.uniform1f(angle,frame.angle);gl.uniform1f(x,frame.x);gl.uniform1f(y,frame.y);
      gl.uniform1fv(states,frame.states);gl.uniform2fv(offsets,frame.offsets);gl.uniform1fv(strength,frame.strength);
      gl.drawArrays(gl.TRIANGLES,0,vertices.length/10);
    }};
  }catch{dispose();return null;}
}
