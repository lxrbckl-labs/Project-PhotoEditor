import { scaledSize, type Rect } from "./crop"
import type { Look } from "./look"
import type { Format } from "./format"

/**
 * WebGL renderer for the night glow look.
 *
 * The glow is built from two small blurred copies of the photo's bright
 * areas (a tight one for the halo, a wide one for the bloom). They are always
 * computed from the whole photo at a fixed small size, so the preview and the
 * full resolution export get exactly the same glow. Only the last step, which
 * combines photo, glow and grain, runs at the output size.
 *
 * A picture can also be saved smaller (`prepare`): a shrunk copy of the crop
 * becomes the image everything else works on, so the glow and grain are
 * laid on after the shrink, at the size the picture is saved at.
 *
 * Image space has v = 0 at the top of the photo in every texture here.
 */

/** Long side of the tight glow buffer, in pixels. */
const GLOW_SIDE = 512

const VERTEX = `#version 300 es
in vec2 aPos;
uniform float uFlipY;
uniform vec4 uRect;
out vec2 vUv;
void main() {
  vec2 uv = aPos * 0.5 + 0.5;
  if (uFlipY > 0.5) uv.y = 1.0 - uv.y;
  vUv = uRect.xy + uv * uRect.zw;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

const ADJUST = `
uniform float uExposure;
uniform float uContrast;
uniform float uSaturation;
vec3 adjust(vec3 c) {
  c *= exp2(uExposure);
  c = (c - 0.5) * uContrast + 0.5;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  return clamp(c, 0.0, 1.0);
}`

/** Keeps only the bright areas: rgb for the bloom, alpha for the halo. */
const BRIGHT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uSrc;
uniform float uBloomThreshold;
uniform float uHalThreshold;
${ADJUST}
void main() {
  vec3 c = adjust(texture(uSrc, vUv).rgb);
  float peak = max(c.r, max(c.g, c.b));
  float bloom = smoothstep(uBloomThreshold, uBloomThreshold + 0.4, peak);
  float halo = smoothstep(uHalThreshold, uHalThreshold + 0.5, peak);
  o = vec4(c * bloom, halo * peak);
}`

/** One direction of a 9 tap gaussian blur, done in 5 samples. */
const BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uDir;
void main() {
  vec4 s = texture(uTex, vUv) * 0.2270270270;
  s += (texture(uTex, vUv + uDir * 1.3846153846) +
        texture(uTex, vUv - uDir * 1.3846153846)) * 0.3162162162;
  s += (texture(uTex, vUv + uDir * 3.2307692308) +
        texture(uTex, vUv - uDir * 3.2307692308)) * 0.0702702703;
  o = s;
}`

const COPY = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
void main() { o = texture(uTex, vUv); }`

/** Photo plus bloom, halo, grain and specks. */
const COMPOSITE = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uSrc;
uniform sampler2D uTight;
uniform sampler2D uWide;
uniform float uEnabled;
uniform float uBloomIntensity;
uniform float uHalThreshold;
uniform float uHalIntensity;
uniform vec3 uHalColor;
uniform float uGrainAmount;
uniform float uGrainColor;
uniform float uGrainCell;
uniform vec2 uImageSize;
uniform uint uSeed;
uniform float uSpeckDensity;
uniform float uSpeckStrength;
uniform float uSpeckPeak;
${ADJUST}

uint pcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float rnd(ivec2 p, uint salt) {
  uint h = pcg(uint(p.x) + pcg(uint(p.y) + pcg(uSeed + salt)));
  return float(h) / 4294967295.0;
}
vec3 screen(vec3 a, vec3 b) {
  return 1.0 - (1.0 - a) * (1.0 - clamp(b, 0.0, 1.0));
}

void main() {
  vec3 src = texture(uSrc, vUv).rgb;
  if (uEnabled < 0.5) {
    o = vec4(src, 1.0);
    return;
  }
  vec3 c = adjust(src);
  vec4 tight = texture(uTight, vUv);
  vec3 wide = texture(uWide, vUv).rgb;

  vec3 bloom = (tight.rgb * 0.6 + wide * 1.3) * uBloomIntensity;
  bloom = 1.0 - exp(-bloom);
  c = screen(c, bloom);

  // The halo is the blurred highlight minus the highlight itself, so bright
  // things keep a clean core and grow a coloured fringe.
  vec3 lit = adjust(src);
  float peak = max(lit.r, max(lit.g, lit.b));
  float core = smoothstep(uHalThreshold, uHalThreshold + 0.5, peak) * peak;
  float fringe = max(tight.a - core * 0.6, 0.0);
  c = screen(c, uHalColor * fringe * uHalIntensity * 1.6);

  ivec2 cell = ivec2(floor(vUv * uImageSize / uGrainCell));
  float mono = rnd(cell, 0u) + rnd(cell, 1u) - 1.0;
  vec3 tinted = vec3(rnd(cell, 2u), rnd(cell, 3u), rnd(cell, 4u)) * 2.0 - 1.0;
  vec3 grain = mix(vec3(mono), tinted, uGrainColor);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float protect = 1.0 - 0.5 * smoothstep(0.5, 1.0, l);
  c += grain * uGrainAmount * 0.3 * protect;

  // Specks: a few scattered cells light up in a pure rainbow colour, like
  // charged particles striking a sensor.
  if (rnd(cell, 5u) < uSpeckDensity) {
    // Hues land between the six plain colours (red, yellow, green, cyan,
    // blue, magenta), so specks come out amber, lime, mint, azure, violet,
    // rose and the shades around them. Each is then tinted toward white by
    // a random amount, so no two share a colour.
    float hue = floor(rnd(cell, 6u) * 6.0) + 0.5 + (rnd(cell, 8u) - 0.5) * 0.7;
    vec3 rainbow = clamp(
      abs(mod(hue + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    rainbow = mix(rainbow, vec3(1.0), rnd(cell, 9u) * 0.4);
    // A spectrum of strengths: most specks sit near the faint end and only
    // a few reach the peak.
    float rank = rnd(cell, 7u);
    float power = mix(uSpeckStrength, uSpeckPeak, rank * rank * rank);
    c += rainbow * power * protect;
  }

  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`

type Program = {
  program: WebGLProgram
  uniform: (name: string) => WebGLUniformLocation | null
}

type Target = {
  texture: WebGLTexture
  framebuffer: WebGLFramebuffer
  w: number
  h: number
}

const FULL: readonly [number, number, number, number] = [0, 0, 1, 1]

export class Renderer {
  private readonly canvas: HTMLCanvasElement
  private readonly gl: WebGL2RenderingContext
  private readonly floatTargets: boolean
  private readonly quad: WebGLVertexArrayObject
  private readonly quadBuffer: WebGLBuffer
  private readonly bright: Program
  private readonly blur: Program
  private readonly copy: Program
  private readonly composite: Program
  /** The image the glow is worked out from: the photo, or a shrunk copy. */
  private source: WebGLTexture | null = null
  private imageW = 0
  private imageH = 0
  /** The photo as uploaded. */
  private photo: WebGLTexture | null = null
  private photoW = 0
  private photoH = 0
  /** A shrunk copy of the crop, while one is wanted. */
  private scaled: Target | null = null
  /** What `scaled` holds, so an unchanged copy is not drawn again. */
  private scaledKey = ""
  /** tight, tight scratch, half, quarter, quarter scratch */
  private targets: Target[] = []

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    })
    if (!gl) throw new Error("This browser does not support WebGL 2.")
    this.canvas = canvas
    this.gl = gl
    this.floatTargets = gl.getExtension("EXT_color_buffer_float") !== null

    this.quadBuffer = gl.createBuffer()
    this.quad = gl.createVertexArray()
    gl.bindVertexArray(this.quad)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    )
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    this.bright = this.build(BRIGHT)
    this.blur = this.build(BLUR)
    this.copy = this.build(COPY)
    this.composite = this.build(COMPOSITE)
  }

  get imageSize() {
    return { w: this.imageW, h: this.imageH }
  }

  /** Upload a photo. Replaces any photo already loaded. */
  setImage(bitmap: ImageBitmap) {
    const gl = this.gl
    this.release()
    this.photoW = bitmap.width
    this.photoH = bitmap.height

    this.photo = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.photo)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR
    )
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.useSource(this.photo, this.photoW, this.photoH)
  }

  /**
   * Get ready to export `crop` (in photo pixels) at `scale` of its size, and
   * return the area to export. At full size that is the crop of the photo
   * itself. Smaller, a shrunk copy of the crop becomes the image (so the
   * glow and grain are worked out at the smaller size), and the area is the
   * whole of it. Call it with a scale of 1 before `render`, which draws the
   * whole photo.
   */
  prepare(crop: Rect, scale: number): Rect {
    if (!this.photo) throw new Error("No photo loaded.")
    if (scale >= 1) {
      if (this.source !== this.photo) {
        this.useSource(this.photo, this.photoW, this.photoH)
      }
      return crop
    }
    const gl = this.gl
    const size = scaledSize(crop, scale)
    const key = `${crop.x},${crop.y},${crop.w},${crop.h},${scale}`
    if (key !== this.scaledKey) {
      if (
        !this.scaled ||
        this.scaled.w !== size.w ||
        this.scaled.h !== size.h
      ) {
        this.dropScaled()
        this.scaled = this.target(size.w, size.h, false)
      }
      // Draw the crop into the smaller texture; the photo's mipmaps keep
      // the shrink smooth.
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.scaled.framebuffer)
      gl.viewport(0, 0, size.w, size.h)
      gl.useProgram(this.copy.program)
      gl.uniform1f(this.copy.uniform("uFlipY"), 0)
      gl.uniform4f(
        this.copy.uniform("uRect"),
        crop.x / this.photoW,
        crop.y / this.photoH,
        crop.w / this.photoW,
        crop.h / this.photoH
      )
      this.bind(0, this.photo)
      gl.uniform1i(this.copy.uniform("uTex"), 0)
      this.draw()
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      this.scaledKey = key
    }
    if (this.source !== this.scaled!.texture) {
      this.useSource(this.scaled!.texture, size.w, size.h)
    }
    return { x: 0, y: 0, w: size.w, h: size.h }
  }

  /** Work from `texture` from now on, with glow buffers sized for it. */
  private useSource(texture: WebGLTexture, w: number, h: number) {
    const gl = this.gl
    this.source = texture
    this.imageW = w
    this.imageH = h
    for (const target of this.targets) {
      gl.deleteFramebuffer(target.framebuffer)
      gl.deleteTexture(target.texture)
    }
    const scale = GLOW_SIDE / Math.max(w, h)
    const gw = Math.max(4, Math.round(w * scale))
    const gh = Math.max(4, Math.round(h * scale))
    const half = [Math.max(2, gw >> 1), Math.max(2, gh >> 1)] as const
    const quarter = [Math.max(1, gw >> 2), Math.max(1, gh >> 2)] as const
    this.targets = [
      this.target(gw, gh),
      this.target(gw, gh),
      this.target(...half),
      this.target(...quarter),
      this.target(...quarter),
    ]
  }

  private dropScaled() {
    if (!this.scaled) return
    const gl = this.gl
    gl.deleteFramebuffer(this.scaled.framebuffer)
    gl.deleteTexture(this.scaled.texture)
    this.scaled = null
    this.scaledKey = ""
  }

  /** Draw the whole photo to the canvas at the canvas's current size. */
  render(look: Look, enabled: boolean) {
    if (!this.source) return
    const gl = this.gl
    if (enabled) this.glow(look)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    this.drawComposite(look, enabled, FULL, true, this.canvas.width)
  }

  /** Render a crop (in image pixels) at full resolution and encode it. */
  async exportImage(
    look: Look,
    enabled: boolean,
    crop: Rect,
    format: Format
  ): Promise<Blob> {
    if (!this.source) throw new Error("No photo loaded.")
    const gl = this.gl
    if (enabled) this.glow(look)

    const out = this.target(crop.w, crop.h, false)
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.framebuffer)
    gl.viewport(0, 0, crop.w, crop.h)
    this.drawComposite(
      look,
      enabled,
      [
        crop.x / this.imageW,
        crop.y / this.imageH,
        crop.w / this.imageW,
        crop.h / this.imageH,
      ],
      false,
      crop.w
    )
    const pixels = new Uint8ClampedArray(crop.w * crop.h * 4)
    gl.readPixels(0, 0, crop.w, crop.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(out.framebuffer)
    gl.deleteTexture(out.texture)

    const flat = document.createElement("canvas")
    flat.width = crop.w
    flat.height = crop.h
    const context = flat.getContext("2d")
    if (!context) throw new Error("Could not create the export canvas.")
    context.putImageData(new ImageData(pixels, crop.w, crop.h), 0, 0)
    return new Promise((resolve, reject) => {
      flat.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(new Error(`${format.label} encoding failed.`)),
        format.type,
        format.quality
      )
    })
  }

  /** Free every GPU resource. The canvas itself can be reused. */
  dispose() {
    const gl = this.gl
    this.release()
    for (const { program } of [
      this.bright,
      this.blur,
      this.copy,
      this.composite,
    ]) {
      gl.deleteProgram(program)
    }
    gl.deleteBuffer(this.quadBuffer)
    gl.deleteVertexArray(this.quad)
  }

  /** Dispose and also give the graphics context back. For throwaway canvases. */
  destroy() {
    this.dispose()
    this.gl.getExtension("WEBGL_lose_context")?.loseContext()
  }

  /** Fill the tight (targets[0]) and wide (targets[3]) glow buffers. */
  private glow(look: Look) {
    const gl = this.gl
    const [tight, tightScratch, half, wide, wideScratch] = this.targets

    this.use(this.bright, tight)
    this.bind(0, this.source)
    gl.uniform1i(this.bright.uniform("uSrc"), 0)
    this.setAdjust(this.bright, look)
    gl.uniform1f(this.bright.uniform("uBloomThreshold"), look.bloomThreshold)
    gl.uniform1f(this.bright.uniform("uHalThreshold"), look.halationThreshold)
    this.draw()

    this.blurPass(tight, tightScratch, look.halationRadius)
    this.blurPass(tight, tightScratch, look.halationRadius * 2)

    this.use(this.copy, half)
    this.bind(0, tight.texture)
    gl.uniform1i(this.copy.uniform("uTex"), 0)
    this.draw()
    this.use(this.copy, wide)
    this.bind(0, half.texture)
    this.draw()

    this.blurPass(wide, wideScratch, look.bloomRadius)
    this.blurPass(wide, wideScratch, look.bloomRadius * 2)
    this.blurPass(wide, wideScratch, look.bloomRadius * 3)
  }

  /** Blur `target` in place, horizontally then vertically. */
  private blurPass(target: Target, scratch: Target, spread: number) {
    const gl = this.gl
    this.use(this.blur, scratch)
    this.bind(0, target.texture)
    gl.uniform1i(this.blur.uniform("uTex"), 0)
    gl.uniform2f(this.blur.uniform("uDir"), spread / target.w, 0)
    this.draw()
    this.use(this.blur, target)
    this.bind(0, scratch.texture)
    gl.uniform2f(this.blur.uniform("uDir"), 0, spread / target.h)
    this.draw()
  }

  private drawComposite(
    look: Look,
    enabled: boolean,
    rect: readonly [number, number, number, number],
    toScreen: boolean,
    outputW: number
  ) {
    const gl = this.gl
    const p = this.composite
    gl.useProgram(p.program)
    gl.uniform1f(p.uniform("uFlipY"), toScreen ? 1 : 0)
    gl.uniform4f(p.uniform("uRect"), ...rect)
    this.bind(0, this.source)
    this.bind(1, this.targets[0].texture)
    this.bind(2, this.targets[3].texture)
    gl.uniform1i(p.uniform("uSrc"), 0)
    gl.uniform1i(p.uniform("uTight"), 1)
    gl.uniform1i(p.uniform("uWide"), 2)
    gl.uniform1f(p.uniform("uEnabled"), enabled ? 1 : 0)
    this.setAdjust(p, look)
    gl.uniform1f(p.uniform("uBloomIntensity"), look.bloomIntensity)
    gl.uniform1f(p.uniform("uHalThreshold"), look.halationThreshold)
    gl.uniform1f(p.uniform("uHalIntensity"), look.halationIntensity)
    gl.uniform3f(p.uniform("uHalColor"), ...look.halationColor)
    gl.uniform1f(p.uniform("uGrainAmount"), look.grainAmount)
    gl.uniform1f(p.uniform("uGrainColor"), look.grainColor)

    // Grain is sized against a 2000 pixel wide photo so it looks the same on
    // any resolution, and is never finer than one output pixel so the scaled
    // down preview does not turn it into shimmer.
    const longSide = Math.max(this.imageW, this.imageH)
    const sourcePerOutput = (rect[2] * this.imageW) / outputW
    const cell = Math.max(
      1,
      (look.grainSize * longSide) / 2000,
      sourcePerOutput
    )
    gl.uniform1f(p.uniform("uGrainCell"), cell)
    gl.uniform2f(p.uniform("uImageSize"), this.imageW, this.imageH)
    gl.uniform1ui(p.uniform("uSeed"), look.grainSeed >>> 0)
    gl.uniform1f(p.uniform("uSpeckDensity"), look.speckDensity)
    gl.uniform1f(p.uniform("uSpeckStrength"), look.speckStrength)
    gl.uniform1f(p.uniform("uSpeckPeak"), look.speckPeak)
    this.draw()
  }

  private setAdjust(p: Program, look: Look) {
    const gl = this.gl
    gl.uniform1f(p.uniform("uExposure"), look.exposure)
    gl.uniform1f(p.uniform("uContrast"), look.contrast)
    gl.uniform1f(p.uniform("uSaturation"), look.saturation)
  }

  /** Select a program and an offscreen target, covering the whole image. */
  private use(p: Program, target: Target) {
    const gl = this.gl
    gl.useProgram(p.program)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.w, target.h)
    gl.uniform1f(p.uniform("uFlipY"), 0)
    gl.uniform4f(p.uniform("uRect"), ...FULL)
  }

  private bind(unit: number, texture: WebGLTexture | null) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
  }

  private draw() {
    const gl = this.gl
    gl.bindVertexArray(this.quad)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  private target(w: number, h: number, allowFloat = true): Target {
    const gl = this.gl
    const float = allowFloat && this.floatTargets
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      float ? gl.RGBA16F : gl.RGBA8,
      w,
      h,
      0,
      gl.RGBA,
      float ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
      null
    )
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const framebuffer = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0
    )
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("The graphics card rejected a render target.")
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return { texture, framebuffer, w, h }
  }

  private release() {
    const gl = this.gl
    this.dropScaled()
    if (this.photo) gl.deleteTexture(this.photo)
    this.photo = null
    this.source = null
    for (const target of this.targets) {
      gl.deleteFramebuffer(target.framebuffer)
      gl.deleteTexture(target.texture)
    }
    this.targets = []
  }

  private build(fragment: string): Program {
    const gl = this.gl
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)
      if (!shader) throw new Error("Could not create a shader.")
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`Shader failed: ${gl.getShaderInfoLog(shader)}`)
      }
      return shader
    }
    const program = gl.createProgram()
    const vertex = compile(gl.VERTEX_SHADER, VERTEX)
    const frag = compile(gl.FRAGMENT_SHADER, fragment)
    gl.attachShader(program, vertex)
    gl.attachShader(program, frag)
    gl.bindAttribLocation(program, 0, "aPos")
    gl.linkProgram(program)
    gl.deleteShader(vertex)
    gl.deleteShader(frag)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Program failed: ${gl.getProgramInfoLog(program)}`)
    }
    const locations = new Map<string, WebGLUniformLocation | null>()
    return {
      program,
      uniform: (name) => {
        if (!locations.has(name)) {
          locations.set(name, gl.getUniformLocation(program, name))
        }
        return locations.get(name) ?? null
      },
    }
  }
}
