const CALM_LO:f32=${lo};
const CALM_HI:f32=${hi};
const CALM_CHOP:f32=${chop};
const MOUTH_FULL:f32=${full};
const MOUTH_HALF:f32=${half};
const MOUTH_IN_LO:f32=${inLo};
const MOUTH_IN_HI:f32=${inHi};
fn oceanCalmChop(p:vec2<f32>)->f32{
  return 1.0-(1.0-CALM_CHOP)*smoothstep(CALM_LO,CALM_HI,p.x-oceanCoastAt(p.y).coast.x);
}
fn oceanMouth(p:vec2<f32>)->f32{
  let band=1.0-smoothstep(MOUTH_FULL,MOUTH_HALF,abs(p.y-material.oceanCove.x));
  let inland=smoothstep(MOUTH_IN_LO,MOUTH_IN_HI,p.x-oceanCoastAt(p.y).coast.x);
  return 1.0-(1.0-band)*(1.0-inland);
}
