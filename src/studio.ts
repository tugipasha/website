import { decodeShell } from './shell.ts'
import * as T from 'three'
import { portraitBounds, positionCamera } from './framing.ts'
import { orientation } from './physics.ts'

const vertexShader = /* glsl */ `
 attribute vec3 clay, meta;
 varying vec3 vP,vN,vColor,local,kind,orig;
 uniform highp sampler2D poses;
 uniform float join, crack, ink, glint, open;
 uniform vec2 viewport;
 varying float sidePx;
 void main(){
   local=position/10000.; orig=normalize(normal);
   kind=vec3(meta.x,meta.y/1024.,meta.z);
   vColor=clay/1024.;
   int i=int(meta.z);
   mat4 pose=mat4(texelFetch(poses,ivec2(0,i),0),texelFetch(poses,ivec2(1,i),0),texelFetch(poses,ivec2(2,i),0),texelFetch(poses,ivec2(3,i),0));
   vec3 pt=local;
   sidePx=0.;
   #ifdef INK_PASS
   {
     pt+=normalize(normal)*.0016;
     sidePx=meta.x<4.5?1.:-1.;
   }
   #endif
   vec4 p=modelMatrix*(pose*vec4(pt,1.));
   vP=p.xyz;
   vN=mat3(modelMatrix)*(mat3(pose)*normal);
   #ifdef LINING_PASS
     vColor=mat3(modelMatrix)*(mat3(pose)*local);
   #elif defined(INK_PASS)
     vColor=mat3(modelMatrix)*(mat3(pose)*vColor);
   #endif
   #ifdef RIM_PASS
     // Rims share the exterior and lining positions. Interpolate the depth
     // through the ceramic, keeping the face normal consistently outward.
     kind.xy=vec2(2.,meta.x/3.);
     if(meta.x>2.5) vN=-vN;
   #endif
   gl_Position=projectionMatrix*viewMatrix*p;
   #ifdef INK_PASS
   {
     vec4 tangent=projectionMatrix*viewMatrix*vec4(cross(normalize(vN),vColor),0.);
     vec2 along=(tangent.xy*gl_Position.w-gl_Position.xy*tangent.w)*viewport;
     vec2 across=vec2(along.y,-along.x)/max(.00001,length(along));
     float extent=1.46+2.4*max(join,ink>0.?1.-smoothstep(ink,ink+.025,kind.y):0.);
     if(glint>=0. && kind.y<=glint+.03)extent=max(extent,4.9);
     sidePx*=extent;
     gl_Position.xy+=across*extent*2./viewport*gl_Position.w;
   }
   #endif
 }
`
const fragmentShader = /* glsl */ `
 precision highp float;
 varying vec3 vP,vN,vColor,local,kind,orig;
 uniform sampler2D flower;
 uniform float flash,glint,join,hairline,visibility,crack,ink,open,wave,pulse,musicGold;
 varying float sidePx;
 vec3 bloom(vec2 p,float a,float size){
   vec2 uv=mat2(cos(a),sin(a),-sin(a),cos(a))*p/size+.5;
   // Fade before the mip footprint reaches a decal's square border.
   vec2 dx=dFdx(uv),dy=dFdy(uv);
   float edge=max(abs(uv.x-.5),abs(uv.y-.5));
   if(edge>=.488) return vec3(1.);
   vec3 col=textureGrad(flower,uv,dx,dy).rgb;
   vec3 inkColor=pow(min(vec3(1),col*1.018),vec3(1.42,1.28,1.18));
   return mix(inkColor,vec3(1),smoothstep(.45,.488,edge));
 }
 // Fine crazing in the clear glaze. Never uses the kintsugi material.
 vec2 cell(vec2 p){
   vec3 h=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
   h+=dot(h,h.yzx+19.19);
   return .14+.72*fract((h.xx+h.yz)*h.zy);
 }
 float crazing(vec2 uv){
   vec2 p=uv*19.+.055*sin(uv.yx*137.)+.014*cos(uv*331.);
   vec2 id=floor(p),f=fract(p);
   float a=8.,b=8.;
   for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
     vec2 k=vec2(i,j),r=k+cell(id+k)-f;
     float d=dot(r,r);
     b=min(b,max(a,d));
     a=min(a,d);
   }
   return 1.-smoothstep(0.,.089,b-a);
 }
 vec3 motif(vec2 uv){
     vec2 a=fract(uv*1.47+.44)-.5;
     vec2 b=fract(uv*1.47+.94)-.5;
     return bloom(a,.4,.83)*bloom(b,-1.25,.47);
 }
 vec3 decor(vec3 p){
   vec3 curls=vec3(1);
   if(kind.y>.05) {
     #ifdef LIGHT_MESH
     curls=motif(vec2(p.z-.32*abs(p.x),p.y));
     #else
     vec3 weights=pow(abs(orig),vec3(4.4));
     weights/=max(.001,dot(weights,vec3(1)));
     curls=weights.x*motif(p.zy)+weights.y*motif(p.xz)+weights.z*motif(p.xy);
     #endif
   }
   if(kind.y>=.66) return curls;
   float x=abs(p.x);
   // The same coordinates on both sides of each cut, including the
   // normally hidden areas underneath the locks.
   vec2 crownUV=vec2(p.z+.12,p.y+.12*p.z);
   vec3 crown=bloom(fract(crownUV*1.66+vec2(.29,.868))-.5,.46,1.)
             *bloom(fract(crownUV*1.66+vec2(.79,.368))-.5,-.56,.67);
   float band=(1.-smoothstep(.196,.36,p.z))*smoothstep(-.54,-.27,p.y);
   band*=max(smoothstep(.025,.132,p.y),1.-smoothstep(-.22,-.115,p.z));
   vec2 uv=vec2((p.z-x)*.707,p.y);
   vec3 cheek=bloom(uv-vec2(.068,-.532),-.33,.663);
   vec3 temple=bloom(uv-vec2(.009,.208),.8,.436);
   vec3 bud=bloom(uv-vec2(.245,-.20),-.15,.16);
   vec2 neck=vec2(atan(x,p.z-.55*p.y-.23)*.60,p.y*1.12);
   vec2 vine=vec2(.67*p.z-.75*x+.23,p.y+.86);
   vec3 leaf=bloom(vine,.7,.302);
   vec3 stem=bloom(neck-vec2(.65,-1.49),.65,1.09)*bloom(neck-vec2(.35,-2.09),-.3,.76);
   return mix(mix(vec3(1),crown,band)*mix(vec3(1),leaf,smoothstep(.28,.46,x)*smoothstep(-.45,-.17,p.z))*mix(vec3(1),cheek*temple*bud,smoothstep(.22,.39,x)*smoothstep(.13,.35,p.z))*mix(vec3(1),stem,(1.-smoothstep(-1.22,-.96,p.y))*smoothstep(-.46,-.09,.45-p.z)),curls,smoothstep(.05,.66,kind.y));
 }
 float boxLight(vec3 r,vec3 center,vec2 halfSize,float softness){
   vec3 d=normalize(center);
   vec3 right=normalize(cross(vec3(0,1,0),d));
   vec2 uv=vec2(dot(r,right),dot(r,cross(d,right)));
   vec2 edge=abs(uv)-halfSize;
   return (1.-smoothstep(-softness,softness,max(edge.x,edge.y)))*step(.1,dot(r,d));
 }
 void main(){
   vec3 n=normalize(vN),v=normalize(cameraPosition-vP);
   if(!gl_FrontFacing) n=-n;
   #ifdef RIM_PASS
     vec3 face=cross(dFdx(vP),dFdy(vP));
     vec3 wall=face*inversesqrt(max(dot(face,face),1.e-24));
     float bevel=.88*(1.-smoothstep(0.,.14,kind.y))-.8*smoothstep(.86,1.,kind.y);
     n=normalize(wall+n*bevel);
   #endif
   #ifdef LINING_PASS
     n=normalize(n-.43*normalize(vColor));
   #endif
   #ifdef INK_PASS
     n=normalize(n+.37*abs(sidePx)*vColor);
   #endif
   vec3 r=reflect(-v,n);
   vec3 l=normalize(vec3(.65,1.,.67));
   float lambert=dot(n,l);
   float side=dot(n,normalize(vec3(-1.,.55,.48)));
   float sky=.5+.5*n.y;
   float fres=pow(1.-max(0.,dot(n,v)),3.);
   float wide=boxLight(r,vec3(.65,.85,.4),vec2(.29,.18),.124);
   float strip=boxLight(r,vec3(1.,.65,-.86),vec2(.16,.53),.18);
   float left=boxLight(r,vec3(-.87,.72,-.41),vec2(.27,.43),.09);
   float fill=boxLight(r,vec3(-.6,.55,1.),vec2(.13,.4),.065);
   float gloss=wide*.31+strip*.47+left*.285+fill*.115+pow(max(0.,dot(r,l)),10.)*.105;
   vec3 result;
   #if defined(LINING_PASS) || defined(RIM_PASS) || defined(INK_PASS)
     float tone=.52+.11*n.y+.12*lambert+.14*sin(9.*r.y+3.*r.x)+.108*cos(12.*r.z);
     result=vec3(1.48,.801,.112)*tone+vec3(1.,.84,.48)*(gloss*1.52+fres*.29);
     #ifdef LINING_PASS
       result=vec3(1.59,.737,.048)*(.234+.111*n.y+.092*cos(3.*r.x+1.5*r.y)+.07*sin(4.*r.z)+.06*sin(13.*local.y+7.*local.z))
         +vec3(1.,.76,.29)*(gloss*1.48+.31*fres+.088+.37*pow(max(0.,dot(r,normalize(vec3(-.25,-.34,.91)))),12.));
     #elif defined(RIM_PASS)
       result=mix(vec3(.94,.81,.655)*(.72+.27*sky),result,smoothstep(.05,.36,kind.y));
     #else
       float tip=1.-smoothstep(.012,.092,abs(kind.y-glint));
       float highlight=flash*(1.-smoothstep(glint-.025,glint+.008,kind.y))*(.92+.08*tip);
       float gold=max(join,ink>0.?1.-smoothstep(ink-.004,ink+.004,kind.y):0.);
       float progress=1.-smoothstep(crack-.018,crack+.001,kind.y);
       float ripple=(1.-smoothstep(.015,.14,abs(kind.y-wave)))*progress;
       float coverage=max(max(progress*visibility,gold),highlight);
       if(coverage<.002)discard;
       float metalWidth=mix(3.1,1.22,musicGold)+sin(24.*local.x+35.*local.y)*.35;
       float width=mix(hairline,metalWidth,gold)+highlight*(3.1+1.2*tip)+ripple*.63+pulse*.18;
       // Integrate the line over the pixel footprint once. Double attenuation
       // used to erase subpixel marks on standard-density monitors.
       float pixel=clamp(fwidth(sidePx),.45,1.28);
       float a=sidePx-.5*pixel,b=sidePx+.5*pixel;
       float alpha=clamp((min(b,.5*width)-max(a,-.5*width))/pixel,0.,1.)*coverage;
       if(alpha<.003)discard;
       vec3 ceramic=vec3(.069,.041,.029);
       vec3 tint=mix(ceramic,result,max(gold,highlight));
       tint=mix(tint,ceramic,.8*ripple);
       tint=mix(tint,mix(vec3(.54,.19,.018),vec3(1.,.86,.47),(.5+.5*tip)*(1.-smoothstep(.15,.49,abs(sidePx)/width))),highlight*.86);
       gl_FragColor=vec4(tint,alpha);
       return;
     #endif
   #else
     vec3 base=decor(local);
     #ifndef LIGHT_MESH
     {
       float grain=crazing(vec2(.72*(local.x+local.z) ,local.y+.14*local.z));
       base*=1.-grain*vec3(.013,.023,.036);
     }
     #endif
     vec3 light=vec3(.48,.364,.268)+sky*vec3(.096,.156,.213)+vec3(.325,.345,.38)*smoothstep(-.4,1.,lambert)+vec3(.14,.143,.17)*max(0.,side);
     light+=vec3(.15,.063,.015)*max(0.,-n.y);
     light*=.762+.238*smoothstep(-.83,.18,n.y);
     result=base*light*pow(max(vColor,vec3(.005)),vec3(.68))+vec3(1.,.98,.97)*(gloss*(.35+.65*vColor.r)+fres*(.09+.20*sky));
   #endif
   result-=.77*max(result-.907,vec3(0.));
   gl_FragColor=vec4(result,1.);
 }
`
export async function studio(canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(26, 1, 0.05, 40)
  // Never transmit the renderer string. Identify known CPU rasterizers
  // locally. A URL override also works on browsers that hide this hint.
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const software =
    info &&
    /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(
      gl.getParameter(info.UNMASKED_RENDERER_WEBGL),
    )
  const choice = new URLSearchParams(location.search).get('quality')
  const lite = choice === 'lite' || (choice !== 'full' && !!software)
  const defines = lite ? { LIGHT_MESH: 1 } : {}
  const base = import.meta.env.BASE_URL
  const [{ packed, index, outer, seams, walls, local }, flower, pieces] = await Promise.all([
    fetch(base + (lite ? 'clay-lite.bin?v=2' : 'clay.bin?v=2'))
      .then((r) => r.arrayBuffer())
      .then((bytes) => decodeShell(new Uint8Array(bytes))),
    new T.TextureLoader().loadAsync(base + 'peony.webp'),
    fetch(base + 'pieces.json').then((r) => r.json()),
  ])
  flower.anisotropy = lite ? 1 : 2
  const buffer = new T.InterleavedBuffer(packed, 12)
  const geo = new T.BufferGeometry()
  ;['position', 'normal', 'clay', 'meta'].forEach((name, i) =>
    geo.setAttribute(name, new T.InterleavedBufferAttribute(buffer, 3, i * 3)),
  )
  geo.setIndex(new T.BufferAttribute(index, 1))
  const matrices = new Float32Array(256 * 16),
    identity = new T.Matrix4()
  for (let i = 0; i < 256; i++) identity.toArray(matrices, 16 * i)
  const poses = new T.DataTexture(matrices, 4, 256, T.RGBAFormat, T.FloatType)
  poses.needsUpdate = true
  const uniforms = {
    open: { value: 0 },
    poses: { value: poses },
    flower: { value: flower },
    crack: { value: 0 },
    ink: { value: 0 },
    join: { value: 0 },
    viewport: { value: new T.Vector2() },
    hairline: { value: 0 },
    visibility: { value: 0 },
    wave: { value: -1 },
    pulse: { value: 0 },
    musicGold: { value: 0 },
    glint: { value: -1 },
    flash: { value: 0 },
  }
  const mat = new T.ShaderMaterial({
    defines,
    uniforms,
    vertexShader,
    fragmentShader,
    side: T.DoubleSide,
  })
  // All passes share the same GPU buffers. Only open the
  // lining and wall ranges while pieces are actually separated.
  const wallStart = index.length - seams - walls
  function sharedRange(start: number, count: number) {
    const g = new T.BufferGeometry()
    for (const [name, attr] of Object.entries(geo.attributes)) g.setAttribute(name, attr)
    g.setIndex(geo.index)
    g.setDrawRange(start, count)
    return g
  }
  // A separate pass lets hardware reject the invisible half of the
  // lining before shading. Only ribbons need transparent pixels.
  const liningMat = new T.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    defines: { ...defines, LINING_PASS: 1 },
  })
  const lining = new T.Mesh(sharedRange(outer, wallStart - outer), liningMat)
  lining.frustumCulled = false
  geo.setDrawRange(0, outer)
  const rimMat = new T.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    side: T.DoubleSide,
    defines: { ...defines, RIM_PASS: 1 },
  })
  const rims = new T.Mesh(sharedRange(wallStart, walls), rimMat)
  rims.frustumCulled = false
  const ribbon = sharedRange(index.length - seams, seams)
  const mesh = new T.Mesh(geo, mat)
  mesh.add(lining, rims)
  const inkMat = new T.ShaderMaterial({
    defines: { ...defines, INK_PASS: 1 },
    uniforms,
    vertexShader,
    fragmentShader,
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
  })
  inkMat.forceSinglePass = true
  const lines = new T.Mesh(ribbon, inkMat)
  lines.frustumCulled = false
  mesh.add(lines)
  mesh.frustumCulled = false
  scene.add(mesh)
  mesh.rotation.copy(orientation)
  const bounds = portraitBounds(packed, index.subarray(0, outer), orientation)
  const last = new T.Vector4()
  let changed = true
  await renderer.compileAsync(scene, camera)
  let scale = 1
  function resolution() {
    const w = Math.max(1, innerWidth),
      h = Math.max(1, innerHeight)
    // Bound actual pixel count on HiDPI/4K displays and portrait phones.
    const ratio =
      Math.min(
        devicePixelRatio,
        2,
        Math.sqrt((lite ? 710000 : 3240000) / (w * h)),
        2880 / Math.max(w, h),
      ) * scale
    renderer.setDrawingBufferSize(w, h, ratio)
    changed = true
  }
  function adapt(slow: boolean) {
    const next = slow ? Math.max(0.58, scale * 0.82) : Math.min(1, scale / 0.82)
    if (Math.abs(next - scale) < 0.01) return
    scale = next
    resolution()
  }
  function resize() {
    const { innerWidth: w, innerHeight: h } = window
    resolution()
    uniforms.viewport.value.set(w, h)
    camera.aspect = w / Math.max(1, h)
    camera.far = Math.max(40, 14 / camera.aspect)
    camera.updateProjectionMatrix()
    changed = true
  }
  resize()
  function draw(yaw = 0, pitch = 0, zoom = 1, roll = 0) {
    if (changed || yaw !== last.x || pitch !== last.y || zoom !== last.z || roll !== last.w) {
      positionCamera(camera, yaw, pitch, zoom, roll, bounds)
      last.set(yaw, pitch, zoom, roll)
      changed = false
    }
    rims.visible = uniforms.open.value > 0
    lining.visible = rims.visible
    // A voice or click runs over a short connected path. Only healing
    // through the entire shell needs every ribbon.
    ribbon.setDrawRange(index.length - seams, uniforms.join.value > 0 ? seams : local)
    lines.visible =
      uniforms.join.value + uniforms.crack.value + uniforms.ink.value > 0 || uniforms.glint.value >= 0
    renderer.render(scene, camera)
  }
  function dispose() {
    for (const g of [geo, ribbon, rims.geometry, lining.geometry]) g.dispose()
    for (const m of [mat, inkMat, rimMat, liningMat]) m.dispose()
    poses.dispose()
    flower.dispose()
    renderer.dispose()
  }
  return { draw, resize, adapt, dispose, lite, pieces, uniforms, matrices, mesh, renderer, camera }
}
