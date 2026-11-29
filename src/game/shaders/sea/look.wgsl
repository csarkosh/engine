const SEA_LOOK_GLOSS:f32=${gloss};
const SEA_LOOK_LIFT:f32=${lift};
const SEA_LOOK_STEEPER:f32=${steeper};
const SEA_LOOK_REFLECT:f32=${reflect};
fn seaLookRipple(amp:f32,breaking:f32)->f32{
  return mix(amp,1.0-breaking,SEA_LOOK_LIFT);
}
