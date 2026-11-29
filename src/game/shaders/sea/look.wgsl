const SEA_LOOK_GLOSS:f32=${gloss};
const SEA_LOOK_LIFT:f32=${lift};
const SEA_LOOK_STEEPER:f32=${steeper};
const SEA_LOOK_REFLECT:f32=${reflect};
const SEA_LOOK_KEEP:f32=${keep};
const SEA_LOOK_SKYLINE:f32=${skyline};
const SEA_LOOK_DEEP:f32=${deep};
const SEA_LOOK_SKYLINE_SOFT:f32=0.05;
fn seaLookRipple(amp:f32,breaking:f32)->f32{
  return mix(amp,1.0-breaking,SEA_LOOK_LIFT);
}
fn seaLookSky(r:vec3<f32>)->f32{
  let landward=smoothstep(0.0,0.5,r.x/max(length(r.xz),1.0e-4));
  return 1.0-landward*(1.0-smoothstep(SEA_LOOK_SKYLINE-SEA_LOOK_SKYLINE_SOFT,SEA_LOOK_SKYLINE+SEA_LOOK_SKYLINE_SOFT,r.y));
}
