// The water. One fixed canvas behind the page draws the joined papers, the
// marbled ink floating on them, and the spaces the ink leaves.
//
// Suminagashi is made by touching water with ink, then with a clear drop that
// pushes the ink outward. The maths is exact for ideal water: a drop of radius
// r at c moves every point p to c + (p - c) * sqrt(1 + r² / |p - c|²). The
// shader runs that backwards, newest drop first, so lines stay sharp at any
// size. Text blocks and kanji are treated as clear drops with odd shapes,
// which is why the ink bends around them.

const MAX_DROPS = 40;
const MAX_VOIDS = 8;
const MAX_GLYPHS = 3;
const MAX_PAPERS = 9;

const VERTEX = `#version 300 es
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uSize; uniform float uScale, uTime, uScroll;
uniform sampler2D uNoise, uGlyphs, uFibre;
uniform int uDropCount, uVoidCount, uGlyphCount, uPaperCount;
uniform vec4 uDrop[${MAX_DROPS}];   // x, y, radius, paper index
uniform vec4 uRing[${MAX_DROPS}];   // rings, seed, tint, strength
uniform vec4 uVoid[${MAX_VOIDS}];   // centre, half size
uniform float uVoidOpen[${MAX_VOIDS}];
uniform vec4 uGlyph[${MAX_GLYPHS}]; // centre, size, atlas cell
uniform float uGlyphOpen[${MAX_GLYPHS}];
uniform vec4 uEdge[${MAX_PAPERS}];  // top, slope, seed, is joined
uniform vec3 uPaper[${MAX_PAPERS}];
uniform vec3 uInk[${MAX_PAPERS}];
uniform vec3 uWet, uSeal, uPointer;
out vec4 colour;

float hash(float n){return fract(sin(n*127.1)*43758.5453);}
vec2 noise(vec2 p){p=p*256.;vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  // Blended by hand: the hardware's 8-bit weights would leave steps in the ink.
  ivec2 a=ivec2(i)&255,b=(a+1)&255;
  return mix(mix(texelFetch(uNoise,a,0).rg,texelFetch(uNoise,ivec2(b.x,a.y),0).rg,f.x),
             mix(texelFetch(uNoise,ivec2(a.x,b.y),0).rg,texelFetch(uNoise,b,0).rg,f.x),f.y)-.5;}

// How far a ring at distance d from a clear shape has been pushed.
float pushed(float d,float r){d=max(d,0.);return d+r-sqrt((d+r)*(d+r)-r*r);}

float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return min(max(q.x,q.y),0.)+length(max(q,0.))-r;}

float glyph(vec2 uv,float cell){
  vec2 c=vec2(mod(cell,4.),floor(cell/4.));
  uv=clamp(uv,.006,.994);
  return (.5-texture(uGlyphs,(c+uv)/vec2(4.,2.)).r)*2.*(60./384.);
}

void main(){
  vec2 px=vec2(gl_FragCoord.x,uSize.y*uScale-gl_FragCoord.y)/uScale;
  vec2 page=vec2(px.x,px.y+uScroll);

  // Which sheet of paper is this, and how near is the tear?
  int sheet=0; float tear=1e4, under=1e4;
  for(int i=1;i<uPaperCount;i++){
    vec4 e=uEdge[i];
    float y=e.x+e.y*(px.x-uSize.x*.5);
    if(abs(px.y-y)<60.||px.y>y){
      y+=noise(vec2(px.x*.00006,e.z)).x*56.+noise(vec2(px.x*.0004,e.z+.3)).x*15.
        +noise(vec2(px.x*.003,e.z+.6)).x*5.;
      float d=px.y-y;
      if(d>0.){sheet=i;tear=d;under=1e4;} else under=min(under,-d);
    }
  }
  vec3 paper=uPaper[sheet], ink=uInk[sheet];

  // Fibres and tooth.
  vec4 fibre=texture(uFibre,page/512.);
  float light=dot(paper,vec3(.3,.6,.1));
  paper+=(fibre.r-.5)*mix(.05,.045,light)+(fibre.g)*mix(.05,.022,light);

  // Slow drift of the water.
  vec2 w=page*.0000105;
  float t=uTime*.00016;
  vec2 q=px;
  float clear=1., pool=0.;

  // Shapes the ink keeps out of, outermost first.
  float r=uPointer.z;
  if(r>1.){
    vec2 d=q-uPointer.xy; float l=length(d)+noise(page*.00003+t*3.).x*r*.35;
    clear*=smoothstep(0.,1.6,l-r);
    q-=normalize(d+.001)*pushed(l-r,r)*smoothstep(r*7.,r,l);
  }
  for(int i=0;i<uVoidCount;i++){
    float o=uVoidOpen[i]; if(o<.005)continue;
    vec4 v=uVoid[i]; vec2 b=v.zw*o; vec2 d=px-v.xy;
    if(box(d,b,0.)>420.)continue;
    float wob=noise(page*.000022+float(i)*.17+t).x*34.+noise(page*.00008+t).y*12.;
    wob*=clamp(v.w/110.,.2,1.);
    float s=box(d,b,min(70.,min(b.x,b.y)))+wob;
    vec2 g=vec2(box(d+vec2(1.,0.),b,min(70.,min(b.x,b.y)))-box(d-vec2(1.,0.),b,min(70.,min(b.x,b.y))),
                box(d+vec2(0.,1.),b,min(70.,min(b.x,b.y)))-box(d-vec2(0.,1.),b,min(70.,min(b.x,b.y))));
    clear*=smoothstep(0.,1.6,s);
    q-=normalize(g+.0001)*pushed(s,90.*o)*smoothstep(420.,60.,s);
  }
  for(int i=0;i<uGlyphCount;i++){
    float o=uGlyphOpen[i]; if(o<.005)continue;
    vec4 g=uGlyph[i]; vec2 uv=(px-g.xy)/g.z+.5;
    if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.)continue;
    float e=.011;
    float s=glyph(uv,g.w)+(1.-o)*.09;
    vec2 n=vec2(glyph(uv+vec2(e,0.),g.w)-glyph(uv-vec2(e,0.),g.w),glyph(uv+vec2(0.,e),g.w)-glyph(uv-vec2(0.,e),g.w))/(2.*e);
    vec2 a=abs(uv-.5);
    float rim=smoothstep(.5,.43,max(a.x,a.y));
    clear*=smoothstep(-.7,.9,s*g.z);
    // Ink held back by an edge collects along it.
    pool=max(pool,(.94*exp(-max(s,0.)*21.))*o*rim);
    q-=n*pushed(s,.055*o)*g.z*smoothstep(.15,.03,s)*rim;
  }

  q+=noise(w+t).xy*130.+noise(w*4.3-t*1.3).xy*34.+noise(w*15.+t*2.).xy*7.;

  float density=0.; vec3 tint=ink;
  for(int i=uDropCount-1;i>=0;i--){
    vec4 d=uDrop[i];
    if(int(d.w)!=sheet||d.z<.5)continue;
    vec2 v=q-d.xy; float l2=dot(v,v),r2=d.z*d.z;
    if(l2<r2){
      vec4 k=uRing[i];
      float a=l2/r2*k.x+noise(vec2(l2/r2*.013,k.y)).x*.7;
      float n=floor(a),f=fract(a),h=.12+hash(n+k.y*57.)*.62;
      float aa=clamp(fwidth(a),.0005,.6);
      float ring=smoothstep(0.,aa,f)*(1.-smoothstep(h-aa*.5,h+aa*.5+.05,f));
      ring=mix(ring,h*.7,smoothstep(.3,.6,aa));
      float wash=mix(1.,.34,smoothstep(0.,h,f))*(.5+.5*hash(n*3.1+k.y));
      density=ring*wash*k.w;
      float c=k.z;
      tint=c>1.5?uSeal:c>.5?uWet:hash(n*7.7+k.y*3.)>.87?mix(ink,uWet,.85):ink;
      break;
    }
    q=d.xy+v*sqrt(1.-r2/l2);
  }
  tint=mix(tint,ink,pool);
  density=(density+pool*(1.-density))*clear*(.86+.28*fibre.r);
  vec3 c=mix(paper,tint,clamp(density,0.,1.));

  // The join: the upper sheet lies on the lower one, its torn lip showing pale fibre.
  if(sheet>0&&uEdge[sheet].w>.5) c*=1.-.24*exp(-tear*.13)-.08*exp(-tear*.03);
  float lip=5.+fibre.r*7.+noise(vec2(px.x*.0012,3.)).x*8.;
  if(under<lip&&uEdge[sheet+1].w>.5) c=mix(c,mix(uPaper[sheet],vec3(.97,.98,.96),.72)+(fibre.r-.5)*.1,smoothstep(lip,lip-2.5,under));
  colour=vec4(c,1.);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
  return shader;
}

/** Kozo paper: tooth in red, long fibres in green. */
function fibreCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const c = canvas.getContext("2d");
  const image = c.createImageData(512, 512);
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = 90 + Math.random() * 76;
    image.data[i + 3] = 255;
  }
  c.putImageData(image, 0, 0);
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 130; i++) {
    const x = Math.random() * 512, y = Math.random() * 512, a = Math.random() * 6.3, l = 15 + Math.random() * 60;
    c.strokeStyle = `rgba(0,${120 + Math.random() * 135},0,${0.25 + Math.random() * 0.5})`;
    c.lineWidth = 0.4 + Math.random() * 0.7;
    // Drawn on all sides so that the sheet tiles.
    for (const ox of [-512, 0, 512]) for (const oy of [-512, 0, 512]) {
      c.beginPath();
      c.moveTo(x + ox, y + oy);
      c.quadraticCurveTo(x + ox + Math.cos(a) * l * 0.5 + l * 0.25, y + oy + Math.sin(a) * l * 0.5, x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
      c.stroke();
    }
  }
  return canvas;
}

export function createWater(canvas, glyphImage) {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
  if (!gl) return null;

  let u;
  function setup() {
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link");
    gl.useProgram(program);
    gl.bindVertexArray(gl.createVertexArray());
    u = new Proxy({}, { get: (cache, name) => (cache[name] ??= gl.getUniformLocation(program, name)) });

    const random = new Uint8Array(256 * 256 * 4).map(() => Math.random() * 256);
    const texture = (unit, name, upload, mipmap) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      upload();
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(u[name], unit);
    };
    const from = (image) => () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    texture(0, "uNoise", () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, random));
    texture(1, "uGlyphs", from(glyphImage));
    texture(2, "uFibre", from(fibreCanvas()), true);
  }
  try {
    setup();
  } catch (error) {
    console.warn("Yohaku: the water could not be drawn.", error);
    return null;
  }
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => { setup(); resize(); });

  let quality = Math.min(window.devicePixelRatio || 1, 1.5);
  let width = 0, height = 0;
  function resize() {
    width = document.documentElement.clientWidth;
    height = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(width * quality);
    canvas.height = Math.round(height * quality);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  resize();

  const flat = (list, size, limit) => {
    const out = new Float32Array(size * limit);
    list.slice(0, limit).forEach((item, i) => out.set(size === 1 ? [item] : item, i * size));
    return out;
  };

  return {
    canvas,
    resize,
    get width() { return width; },
    get height() { return height; },
    /** Trades sharpness for speed on slow machines. */
    lower() {
      if (quality <= 0.6) return false;
      quality = Math.max(0.6, quality * 0.78);
      resize();
      return true;
    },
    draw(s) {
      gl.uniform2f(u.uSize, width, height);
      gl.uniform1f(u.uScale, canvas.height / height);
      gl.uniform1f(u.uTime, s.time);
      gl.uniform1f(u.uScroll, s.scroll);
      const drops = s.drops.slice(-MAX_DROPS);
      gl.uniform1i(u.uDropCount, drops.length);
      if (drops.length) {
        gl.uniform4fv(u.uDrop, flat(drops.map((d) => [d.x, d.y, d.r, d.paper]), 4, MAX_DROPS));
        gl.uniform4fv(u.uRing, flat(drops.map((d) => [d.rings, d.seed, d.tint, d.strength]), 4, MAX_DROPS));
      }
      gl.uniform1i(u.uVoidCount, Math.min(s.voids.length, MAX_VOIDS));
      gl.uniform4fv(u.uVoid, flat(s.voids.map((v) => v.box), 4, MAX_VOIDS));
      gl.uniform1fv(u.uVoidOpen, flat(s.voids.map((v) => v.open), 1, MAX_VOIDS));
      gl.uniform1i(u.uGlyphCount, Math.min(s.glyphs.length, MAX_GLYPHS));
      gl.uniform4fv(u.uGlyph, flat(s.glyphs.map((g) => g.box), 4, MAX_GLYPHS));
      gl.uniform1fv(u.uGlyphOpen, flat(s.glyphs.map((g) => g.open), 1, MAX_GLYPHS));
      gl.uniform1i(u.uPaperCount, s.papers.length);
      gl.uniform4fv(u.uEdge, flat(s.papers.map((p) => p.edge), 4, MAX_PAPERS));
      gl.uniform3fv(u.uPaper, flat(s.papers.map((p) => p.paper), 3, MAX_PAPERS));
      gl.uniform3fv(u.uInk, flat(s.papers.map((p) => p.ink), 3, MAX_PAPERS));
      gl.uniform3fv(u.uWet, s.wet);
      gl.uniform3fv(u.uSeal, s.seal);
      gl.uniform3fv(u.uPointer, s.pointer);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
