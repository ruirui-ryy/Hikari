import * as T from './vendor/three/three.module.js';
const stage = document.querySelector('#stage');
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(32, 1, 0.1, 100);
let renderer;
try { renderer = new T.WebGLRenderer({ antialias: true, alpha: true }); }
catch { document.querySelector('#status').textContent = '当前浏览器无法开启 WebGL，请换用支持 3D 的浏览器。'; throw new Error('WebGL unavailable'); }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); stage.prepend(renderer.domElement);
scene.add(new T.HemisphereLight(0xfffaf0, 0x8d829b, 2.5));
const light = new T.DirectionalLight(0xffe4bd, 3); light.position.set(-3, 6, 5); scene.add(light);
const rim = new T.DirectionalLight(0xffffff, 2); rim.position.set(3, 4, -3); scene.add(rim);
const palette = { skin: 0xffd4bf, white: 0xf8f0fa, gold: 0xe6b354, hair: 0xf3c775, dark: 0x443c50, red: 0xdc3662, eye: 0x6e1739 };
const mats = Object.fromEntries(Object.entries(palette).map(([k,c]) => [k, new T.MeshStandardMaterial({color:c, roughness:k==='gold'?.35:.8, metalness:k==='gold'?.55:0, flatShading:true})]));
function mesh(parent, geo, mat, x=0,y=0,z=0, scale) { const m = new T.Mesh(geo, mats[mat]); m.position.set(x,y,z); if(scale)m.scale.set(...scale); parent.add(m); return m; }
function ball(p,mat,x,y,z,s) { return mesh(p,new T.SphereGeometry(1,12,8),mat,x,y,z,s); }
function joint(p,x,y,z,name) { const g=new T.Group(); g.name=name;g.position.set(x,y,z);p.add(g);return g; }
function tube(p,mat,top,bottom,len,x=0,y=0,z=0,n=10){return mesh(p,new T.CylinderGeometry(top,bottom,len,n),mat,x,y,z);}
function gem(p,x,y,z,size=.1){const g=mesh(p,new T.OctahedronGeometry(size), 'red',x,y,z);g.scale.set(.7,1.3,.4);return g;}
const root=joint(scene,0,0,0,'Hikari');
const hips=joint(root,0,1.55,0,'hips');
const torso=joint(hips,0,0,0,'spine');
tube(torso,'white',.37,.26,.67,0,.32,0);
for(const s of [-1,1]){const panel=tube(torso,'dark',.065,.055,.58,s*.28,.3,.08);panel.rotation.z=s*.2;}
tube(torso,'dark',.30,.30,.10,0,.02,0);tube(torso,'gold',.31,.31,.025,0,.07,0);gem(torso,0,.04,.32,.13);
tube(torso,'skin',.10,.11,.20,0,.77,0);tube(torso,'dark',.13,.13,.12,0,.77,0);tube(torso,'gold',.135,.135,.02,0,.83,0);
gem(torso,0,.65,.31,.08);
for(const s of [-1,1]){const bow=mesh(torso,new T.ConeGeometry(.13,.25,3),'white',s*.1,.58,.34);bow.rotation.z=s*1.1;}
const head=joint(torso,0,1.10,0,'head');
ball(head,'skin',0,0,0,[.33,.39,.29]);
ball(head,'hair',0,.11,-.08,[.36,.35,.29]);
for(const s of [-1,1]){
 ball(head,'skin',s*.325,-.025,0,[.06,.10,.055]);
 ball(head,'dark',s*.135,.015,.264,[.090,.105,.035]);
 ball(head,'white',s*.135,.005,.283,[.077,.084,.02]);
 ball(head,'red',s*.135,.003,.302,[.044,.069,.014]);
 ball(head,'eye',s*.135,.003,.314,[.022,.046,.008]);
 ball(head,'white',s*.122,.03,.321,[.013,.019,.005]);
 const brow=mesh(head,new T.BoxGeometry(.13,.018,.015),'hair',s*.135,.15,.27);brow.rotation.z=-s*.13;
}
ball(head,'skin',0,-.075,.285,[.035,.04,.03]);
ball(head,'red',0,-.18,.265,[.050,.018,.009]);
// Sculpted tapered locks, with a central swept fringe and long articulated back hair.
function lock(p, points, radius){const curve=new T.CatmullRomCurve3(points.map(v=>new T.Vector3(...v)));return mesh(p,new T.TubeGeometry(curve,10,radius,5,false),'hair');}
for(let i=0;i<7;i++){const x=(i-3)*.092; lock(head,[[x,.32,.05],[x*.85,.28,.25],[x+.055,.10-Math.abs(x)*.22,.29]],.055);}
const hair=joint(head,0,.12,-.19,'backHair');
for(let i=0;i<11;i++){const x=(i-5)*.067;const side=Math.sign(x);lock(hair,[[x,0,0],[x*1.5,-.45,-.06],[x*1.9+side*.10,-.95,.02],[x*1.5+side*.09,-1.38+(i%3)*.08,.10]],.075);}
for(const s of [-1,1])lock(head,[[s*.29,.12,.12],[s*.36,-.35,.19],[s*.39,-.70,.16]],.05);
const ornament=joint(head,-.31,.22,.11,'sun');
const ring=mesh(ornament,new T.TorusGeometry(.15,.026,5,16),'gold');
for(let i=0;i<8;i++){const a=i*Math.PI/4;const ray=mesh(ornament,new T.ConeGeometry(.035,.15,4),'gold',Math.sin(a)*.21,Math.cos(a)*.21,0);ray.rotation.z=-a;}
gem(ornament,0,0,.035,.115);
// Individual skirt panels follow the hips and sway independently of the legs.
const skirt=joint(hips,0,-.02,0,'skirt');
tube(skirt,'dark',.28,.52,.43,0,-.22,0,12);
for(let i=0;i<12;i++){const a=i*Math.PI/6;const panel=joint(skirt,0,0,0,`pleat${i}`);const vertices=[];for(const [r,y] of [[.285,0],[.55,-.49]])for(const angle of [a-.25,a+.25])vertices.push(Math.sin(angle)*r,y,Math.cos(angle)*r);const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));geo.setIndex([0,2,1,1,2,3]);geo.computeVertexNormals();const m=mesh(panel,geo,'white');m.material=mats.white.clone();m.material.side=T.DoubleSide;
const trim=mesh(panel,new T.BoxGeometry(.27,.025,.025),'gold',Math.sin(a)*.54,-.49,Math.cos(a)*.54);trim.rotation.y=a;}
const tail=mesh(skirt,new T.ConeGeometry(.28,.95,3),'white',.26,-.58,-.29);tail.rotation.z=.15;gem(skirt,.26,-1.08,-.29,.065);
const limbs={};
for(const s of [-1,1]){
 const key=s===-1?'R':'L';
 const arm=joint(torso,s*.40,.61,0,`${key}Shoulder`);arm.rotation.z=s*.17;
 ball(arm,'skin',0,-.07,0,[.12,.15,.12]);tube(arm,'white',.12,.20,.18,0,-.20,0);tube(arm,'gold',.20,.20,.02,0,-.29,0);
 tube(arm,'skin',.075,.065,.31,0,-.36,0);
 const elbow=joint(arm,0,-.51,0,`${key}Elbow`);tube(elbow,'white',.105,.075,.31,0,-.16,0);tube(elbow,'gold',.11,.11,.035,0,-.035,0);gem(elbow,0,-.14,.10,.065);
 const hand=joint(elbow,0,-.36,0,`${key}Hand`);ball(hand,'skin',0,-.05,0,[.075,.10,.04]);
 for(let f=0;f<4;f++)ball(hand,'skin',(f-1.5)*.029,-.14,0,[.013,.055,.019]);ball(hand,'skin',s*.07,-.07,.01,[.025,.05,.025]);
 const leg=joint(hips,s*.17,-.20,0,`${key}Hip`);tube(leg,'skin',.12,.085,.53,0,-.265,0);
 const knee=joint(leg,0,-.53,0,`${key}Knee`);ball(knee,'skin',0,0,0,[.085,.09,.085]);tube(knee,'skin',.085,.055,.48,0,-.24,0);
 tube(knee,'white',.105,.085,.32,0,-.44,0);tube(knee,'gold',.11,.11,.025,0,-.285,0);ball(knee,'white',0,-.59,.065,[.105,.095,.20]);ball(knee,'dark',0,-.66,.065,[.11,.025,.21]);gem(knee,0,-.42,.10,.065);
 limbs[key]={arm,elbow,hand,leg,knee};
}
const platform=mesh(scene,new T.CylinderGeometry(1.05,1.10,.10,64),'white',0,-.035,0);mesh(scene,new T.TorusGeometry(1.01,.014,6,64),'gold',0,.02,0).rotation.x=Math.PI/2;
let motion='idle',paused=false,time=0,yaw=.12,pitch=.08,distance=6.4;
function view(){camera.position.set(Math.sin(yaw)*Math.cos(pitch)*distance,1.65+Math.sin(pitch)*distance,Math.cos(yaw)*Math.cos(pitch)*distance);camera.lookAt(0,1.65,0);}
function resize(){const {width,height}=stage.getBoundingClientRect();renderer.setSize(width,height);camera.aspect=width/height;camera.updateProjectionMatrix();view();}new ResizeObserver(resize).observe(stage);
document.querySelectorAll('[data-motion]').forEach(b=>b.onclick=()=>{motion=b.dataset.motion;document.querySelectorAll('[data-motion]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));});
document.querySelector('#pause').onclick=e=>{paused=!paused;e.target.textContent=paused?'继续':'暂停';};
document.querySelector('#reset').onclick=()=>{yaw=0;pitch=.08;distance=6.4;view();};
document.querySelector('#wire').onchange=e=>root.traverse(o=>{if(o.isMesh)o.material.wireframe=e.target.checked;});
const pointers=new Map();let pinch=0;
stage.onpointerdown=e=>{stage.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);pinch=0;};
stage.onpointermove=e=>{if(!pointers.has(e.pointerId))return;const old=pointers.get(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);if(pointers.size===1){yaw-=(e.clientX-old[0])*.008;pitch=T.MathUtils.clamp(pitch+(e.clientY-old[1])*.005,-.4,.65);}else{const [a,b]=[...pointers.values()];const d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pinch)distance=T.MathUtils.clamp(distance*pinch/d,3.5,10);pinch=d;}view();};
stage.onpointerup=stage.onpointercancel=e=>{pointers.delete(e.pointerId);pinch=0;};stage.addEventListener('wheel',e=>{e.preventDefault();distance=T.MathUtils.clamp(distance+e.deltaY*.004,3.5,10);view();},{passive:false});
function animate(t){
 root.position.y=motion==='dance'?.06*Math.abs(Math.sin(t*3)):0;hips.position.y=motion==='sit'?1.10:1.55;
 torso.rotation.set(0,0,Math.sin(t*1.5)*.015);head.rotation.set(0,Math.sin(t*.8)*.06,0);hair.rotation.x=Math.sin(t*1.3)*.035;skirt.rotation.x=0;
 for(const [key,l] of Object.entries(limbs)){const s=key==='R'?-1:1;l.arm.rotation.set(0,0,s*.17);l.elbow.rotation.set(-.10,0,0);l.hand.rotation.set(0,0,0);l.leg.rotation.set(0,0,0);l.knee.rotation.set(0,0,0);
 if(motion==='walk'){l.leg.rotation.x=s*Math.sin(t*4)*.5;l.knee.rotation.x=Math.max(0,-s*Math.sin(t*4))*.7;l.arm.rotation.x=-s*Math.sin(t*4)*.4;skirt.rotation.x=Math.sin(t*4)*.06;}
 if(motion==='dance'){l.arm.rotation.z=s*(1.1+Math.sin(t*3)*.5);l.elbow.rotation.x=-.5;l.leg.rotation.z=s*.08;torso.rotation.z=Math.sin(t*3)*.12;}
 if(motion==='sit'){l.leg.rotation.x=-Math.PI/2;l.knee.rotation.x=Math.PI/2;l.arm.rotation.x=-.5;l.elbow.rotation.x=-.5;skirt.rotation.x=-.32;}
 if(motion==='pose')l.arm.rotation.z=s*Math.PI/2;
 }if(motion==='wave'){limbs.R.arm.rotation.z=-2.35;limbs.R.elbow.rotation.z=Math.sin(t*6)*.35;limbs.R.hand.rotation.z=Math.sin(t*6)*.18;head.rotation.z=-.08;}
}
let previous=0;renderer.setAnimationLoop(ms=>{const dt=Math.min((ms-previous)/1000,.05);previous=ms;if(!paused)time+=dt*Number(document.querySelector('#speed').value);animate(time);renderer.render(scene,camera);});
document.querySelector('#status').textContent='HIKARI / 低面数动作原型';
