import * as THREE from 'three'
import { WORLD_SIZE } from './island'

export const uniforms = {
  uTime: { value: 0 },
  uWind: { value: 0.35 },
  uMask: { value: null as THREE.Texture | null },
}

const NOISE = /* glsl */ `
float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x),
             mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
`

const HEADER = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform sampler2D uMask;
varying vec3 vGround;
varying vec4 vBlade;
vec4 maskAt(vec2 xz) { return texture2D(uMask, xz / ${WORLD_SIZE.toFixed(1)} + 0.5); }
${NOISE}
vec2 windAt(vec2 xz) {
  float gust = vnoise(xz * 0.22 - vec2(uTime * 0.7, uTime * 0.35));
  float flutter = sin(uTime * 2.6 + xz.x * 1.9 + xz.y * 1.3);
  return vec2(0.8, 0.45) * uWind * ((gust - 0.25) * 1.5 + flutter * 0.2);
}
`

/** 法线不随正反面翻转：叶片整体按「一团体积」受光，否则背面叶片会碎成黑点。 */
const UNFLIPPED_NORMAL = /* glsl */ `
vec3 normal = normalize(vNormal);
vec3 nonPerturbedNormal = normal;
`

type Injections = Partial<Record<'vertex' | 'fragment', Record<string, string>>>

function injectLambert(
  key: string,
  params: THREE.MeshLambertMaterialParameters,
  injections: Injections,
) {
  const material = new THREE.MeshLambertMaterial(params)
  const apply = (source: string, chunks: Record<string, string> = {}) =>
    Object.entries(chunks).reduce((code, [chunk, replacement]) => {
      const include = `#include <${chunk}>`
      if (!code.includes(include)) throw new Error(`材质 ${key} 找不到注入点 ${include}`)
      return code.replace(include, replacement)
    }, source.replace('#include <common>', `#include <common>\n${HEADER}`))

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = apply(shader.vertexShader, injections.vertex)
    shader.fragmentShader = apply(shader.fragmentShader, injections.fragment)
  }
  material.customProgramCacheKey = () => key
  return material
}

export function createGrassMaterial() {
  return injectLambert('grass', { side: THREE.DoubleSide }, {
    vertex: {
      beginnormal_vertex: /* glsl */ `
        vec3 objectNormal = normalize(vec3(sin(aRand.x) * 0.28, 1.0, cos(aRand.x) * 0.28));`,
      begin_vertex: /* glsl */ `
        vec4 mask = maskAt(aRoot.xz);
        float patchy = vnoise(aRoot.xz * 0.9);
        float rim = 1.0 - smoothstep(0.0, 0.28, mask.a);
        float bare = max(smoothstep(0.3, 0.6, mask.g), smoothstep(0.22, 0.45, mask.b));
        float h = mix(0.1, 0.78, mask.r) * (0.55 + 0.6 * aRand.y) * (0.75 + 0.5 * patchy);
        h *= (1.0 + rim * 0.35) * (1.0 - bare);
        float y = position.y;
        float lean = (0.18 + aRand.z * 0.55) * h * y * y;
        vec2 across = vec2(cos(aRand.x), sin(aRand.x));
        vec2 along = vec2(-across.y, across.x);
        vec2 sway = windAt(aRoot.xz) * h * y * y * 1.1;
        float width = 0.058 * (0.7 + aRand.y * 0.6) * step(0.015, h);
        vec3 transformed = aRoot;
        transformed.xz += across * position.x * width + along * lean + sway;
        transformed.y += h * y * (1.0 - 0.18 * aRand.z * y);
        vGround = aRoot;
        vBlade = vec4(y, aRand.y, patchy, rim);`,
      common: `#include <common>\nattribute vec3 aRoot;\nattribute vec3 aRand;`,
    },
    fragment: {
      normal_fragment_begin: UNFLIPPED_NORMAL,
      color_fragment: /* glsl */ `
        vec3 root = vec3(0.030, 0.105, 0.040);
        vec3 tip = mix(vec3(0.150, 0.360, 0.060), vec3(0.420, 0.560, 0.090), vBlade.z * 0.75 + vBlade.y * 0.3);
        tip = mix(tip, vec3(0.070, 0.240, 0.085), vBlade.w * 0.75);
        diffuseColor.rgb = mix(root, tip, smoothstep(0.0, 0.95, vBlade.x));`,
    },
  })
}

export function createGroundMaterial() {
  return injectLambert('ground', {}, {
    vertex: {
      begin_vertex: /* glsl */ `
        vec3 transformed = position;
        vec4 mask = maskAt(position.xz);
        transformed.y -= 0.42 * smoothstep(0.3, 0.8, mask.b) + 0.05 * smoothstep(0.4, 0.8, mask.g);
        vGround = position;
        vBlade = vec4(0.0);`,
    },
    fragment: {
      color_fragment: /* glsl */ `
        vec4 mask = maskAt(vGround.xz);
        float grain = vnoise(vGround.xz * 9.0) * 0.6 + vnoise(vGround.xz * 23.0) * 0.4;
        float edge = mask.g + (vnoise(vGround.xz * 5.0) - 0.5) * 0.25;
        vec3 soil = mix(vec3(0.045, 0.120, 0.045), vec3(0.080, 0.180, 0.055), grain);
        vec3 path = mix(vec3(0.560, 0.270, 0.140), vec3(0.780, 0.430, 0.250), smoothstep(0.25, 0.75, grain));
        path *= mix(0.6, 1.0, smoothstep(0.45, 0.8, edge));
        diffuseColor.rgb = mix(soil, path, smoothstep(0.38, 0.5, edge));
        vec3 bank = mix(vec3(0.300, 0.190, 0.120), vec3(0.460, 0.330, 0.200), grain);
        diffuseColor.rgb = mix(diffuseColor.rgb, bank, smoothstep(0.25, 0.42, mask.b));`,
    },
  })
}

export function createWaterMaterial() {
  return injectLambert('water', { transparent: true }, {
    vertex: {
      begin_vertex: /* glsl */ `
        vec3 transformed = position;
        transformed.y -= 0.13;
        vGround = position;
        vBlade = vec4(0.0);`,
    },
    fragment: {
      color_fragment: /* glsl */ `
        float depth = maskAt(vGround.xz).b + (vnoise(vGround.xz * 3.0 + uTime * 0.15) - 0.5) * 0.08;
        if (depth < 0.44) discard;
        vec2 flow = vGround.xz * vec2(1.0, 2.4) + vec2(uTime * 0.22, uTime * 0.12);
        float warp = vnoise(flow * 0.9);
        float ripple = vnoise(flow * 1.5 + warp * 2.2);
        vec3 water = mix(vec3(0.055, 0.215, 0.215), vec3(0.120, 0.400, 0.350), smoothstep(0.25, 0.8, ripple));
        water += vec3(0.25, 0.38, 0.32) * smoothstep(0.80, 0.90, ripple);
        float foam = 1.0 - smoothstep(0.46, 0.62, depth);
        water = mix(water, vec3(0.42, 0.66, 0.56), foam * 0.65);
        diffuseColor = vec4(water, mix(0.72, 0.95, smoothstep(0.5, 0.95, depth)));`,
    },
  })
}

/** 植物通用材质：顶点色 + 按离地高度摇摆。stiffness 越大越不容易晃。 */
export function createPlantMaterial(stiffness: number) {
  const sway = (1 / stiffness).toFixed(4)
  return injectLambert(`plant-${sway}`, { side: THREE.DoubleSide, vertexColors: true }, {
    vertex: {
      begin_vertex: /* glsl */ `
        vec3 transformed = position;
        #ifdef USE_INSTANCING
          vec4 anchor = modelMatrix * instanceMatrix[3];
        #else
          vec4 anchor = modelMatrix[3];
        #endif
        float bend = max(position.y, 0.0);
        transformed.xz += windAt(anchor.xz + position.xz * 0.6) * bend * bend * ${sway};
        vGround = anchor.xyz;
        vBlade = vec4(0.0);`,
    },
    fragment: { normal_fragment_begin: UNFLIPPED_NORMAL },
  })
}

export const createRockMaterial = () => new THREE.MeshLambertMaterial({ vertexColors: true })
