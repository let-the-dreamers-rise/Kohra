// WebGL2 renderer: full-resolution video, low-res transmission map, Koschmieder inverted per pixel.
const VS = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = vec2(p.x*0.5+0.5, 0.5-p.y*0.5); gl_Position = vec4(p,0.,1.); }`;
const FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D vid; uniform sampler2D tmap; uniform vec3 A; uniform float mixv; uniform float split;
void main(){
  vec3 I = texture(vid, uv).rgb;
  float t = texture(tmap, uv).r;
  vec3 J = (I - A) / max(t, 0.2) + A;
  J = clamp(J, 0., 1.);
  // gentle tone lift so recovered detail reads on a phone screen
  J = pow(J, vec3(0.92));
  // beyond the fog wall (t near zero) nothing real is left to recover, so leave the fog as fog
  float trust = smoothstep(0.12, 0.38, t);
  float useJ = (uv.x < split ? mixv : 0.) * trust;
  o = vec4(mix(I, J, useJ), 1.);
  if (abs(uv.x - split) < 0.0016 && split < 0.999 && split > 0.001) o = vec4(1.);
}`;

export class SeeThrough {
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  vidTex: WebGLTexture;
  tTex: WebGLTexture;
  t8 = new Uint8Array(0);
  canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 not available');
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    this.prog = p;
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const mk = () => {
      const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.vidTex = mk(); this.tTex = mk();
  }
  draw(src: TexImageSource, sw: number, sh: number, t: Float32Array, tw: number, th: number, A: number[], mixv: number, split: number) {
    const gl = this.gl;
    if (this.canvas.width !== sw || this.canvas.height !== sh) { this.canvas.width = sw; this.canvas.height = sh; }
    gl.viewport(0, 0, sw, sh);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.vidTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (this.t8.length !== t.length) this.t8 = new Uint8Array(t.length);
    for (let i = 0; i < t.length; i++) this.t8[i] = Math.max(0, Math.min(255, t[i] * 255));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, tw, th, 0, gl.RED, gl.UNSIGNED_BYTE, this.t8);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'vid'), 0);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'tmap'), 1);
    gl.uniform3f(gl.getUniformLocation(this.prog, 'A'), A[0], A[1], A[2]);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'mixv'), mixv);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'split'), split);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
