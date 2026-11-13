// Glass lighting and section projection adapted from the Atelier working model.
export const soleVertex = `
  precision highp float;attribute vec3 aPos,aNormal;attribute vec4 aMark;
  uniform float states[30],strength[30];uniform vec2 viewport;uniform float angle,clock,px,py;uniform vec2 offset[30];
  varying vec3 N,P;varying vec4 mark;varying float material,selected;
  void main(){
    vec3 p=aPos;vec2 off=offset[int(aMark.z)];float b=sin(clock*.62);
    vec2 q=vec2(324.+p.x*(1.045-.09*angle)+p.y*(.48+.23*angle),196.-p.x*(.34-.20*angle)+p.y*(.68-.28*angle+py*.028)-p.z*(.93+.20*angle))+off;
    float tilt=radians(b*.73+px*2.8);q=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*(q-vec2(324.,170.))+vec2(324.+px*5.,170.+b*3.+py*4.);
    float scale=min(viewport.x/640.,viewport.y/355.);
    vec2 nd=(q-vec2(320.,177.5))*vec2(2.,-2.)*scale/viewport;
    vec3 eye=normalize(vec3(-.45-.27*angle,.91-.11*angle,.83-.34*angle));
    gl_Position=vec4(nd,-dot(p,eye)/480.,1.);
    selected=strength[int(aMark.z)];P=p;N=aNormal;mark=aMark;material=states[int(aMark.z)];
  }`;
export const soleFragment = `
  precision highp float;varying vec3 N,P;varying vec4 mark;varying float material,selected;
  uniform float angle,clock,px,py;
  float band(float d,float k){return exp(-d*d*k);}
  vec3 room(vec3 r,float sweep){
    vec3 c=mix(vec3(.014,.034,.024),vec3(.075,.14,.102),r.z*.5+.5);
    c+=vec3(.70,.98,.80)*band(r.x+.46*r.y+.23,.0+33.)*smoothstep(-.90,.1,r.z);
    c+=vec3(1.46,1.38,1.02)*band(r.z-.57+.13*r.x+sweep,190.);
    c+=vec3(.66,.99,.88)*band(r.x+.23*r.z-.69,390.)*(.4+.6*smoothstep(-.5,.3,r.y));
    c+=vec3(.83,.63,.34)*band(r.y-.55*r.x+.43,29.);
    return c;
  }
  void main(){
    float s=material;
    vec3 tint=s<.5?vec3(.25,.63,.49):s<1.5?vec3(.14,.73,.50):s<2.5?vec3(.93,.69,.35):s<3.5?vec3(.68,.82,.62):s<4.5?vec3(.90,.54,.26):s<5.5?vec3(.56,.72,.65):vec3(.44,.81,.59);
    vec3 V=normalize(vec3(-.45-.27*angle+px*.12,.91-.11*angle+py*.08,.83-.34*angle)-P*.00052);
    vec3 n=faceforward(normalize(N),-V,normalize(N));
    float curve=mark.x, lane=mark.y, top=mark.w;
    n=normalize(n+vec3(.037*sin(curve*13.+lane*4.),.055*cos(curve*12.-lane*4.),0.)*top);
    float fres=pow(1.-abs(dot(n,V)),2.);
    float light=.105*sin(clock*.38+P.x*.004)+px*.13+py*.035;
    vec3 refl=room(reflect(-V,n),light),trans=room(refract(-V,n,.72),light*.45);
    float beams=band(cos(P.x*.012+P.y*.009+clock*.32),22.);
    vec3 col=(.17+.12*beams)*tint+(.34*tint+.15)*trans+(.68+.53*fres)*refl;
    col+=fres*tint*.37;
    // A pair of interrupted tread channels catches the light at the rounded lip.
    float stripe=1.-smoothstep(.09,.27,abs(fract(curve*30.)-.51));
    float tread=top*stripe*smoothstep(.23,.32,abs(lane))*(1.-smoothstep(.80,.88,abs(lane)));
    col*=1.-.46*tread;
    if(top<.5){
      float core=smoothstep(4.,25.,P.z);
      col=col*(.36+.23*core)+(.12+.13*beams)*tint;
      col+=vec3(.15,.26,.18)*band(P.z-10.-4.*sin(curve*15.),.08);
    }
    float rim=top*max(smoothstep(.78,1.,abs(lane)),smoothstep(.77,1.,abs(mark.x*60.-2.*mark.z-1.)));
    col+=rim*vec3(.16,.18,.13);
    col=mix(col*.37,col,selected);
    col=1.-exp(-col*1.62);
    gl_FragColor=vec4(pow(col,vec3(.89)),1.);
  }`;
