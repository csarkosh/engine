const RIVER_CHOP_CALM:f32=${calm};
const RIVER_CHOP_AMP0:f32=${amp0};
const RIVER_CHOP_K0:f32=${k0};
const RIVER_CHOP_OMEGA0:f32=${omega0};
const RIVER_CHOP_COS0:f32=${cos0};
const RIVER_CHOP_SIN0:f32=${sin0};
const RIVER_CHOP_PHASE0:f32=${phase0};
const RIVER_CHOP_AMP1:f32=${amp1};
const RIVER_CHOP_K1:f32=${k1};
const RIVER_CHOP_OMEGA1:f32=${omega1};
const RIVER_CHOP_COS1:f32=${cos1};
const RIVER_CHOP_SIN1:f32=${sin1};
const RIVER_CHOP_PHASE1:f32=${phase1};
const RIVER_CHOP_AMP2:f32=${amp2};
const RIVER_CHOP_K2:f32=${k2};
const RIVER_CHOP_OMEGA2:f32=${omega2};
const RIVER_CHOP_COS2:f32=${cos2};
const RIVER_CHOP_SIN2:f32=${sin2};
const RIVER_CHOP_PHASE2:f32=${phase2};
fn riverChopSlope(xz:vec2<f32>,t:f32,dir:vec2<f32>,wind01:f32)->vec2<f32>{
  let s=RIVER_CHOP_CALM+(1.0-RIVER_CHOP_CALM)*clamp(wind01,0.0,1.0);
  var slope=vec2<f32>(0.0);
  {let u=vec2<f32>(RIVER_CHOP_COS0*dir.x-RIVER_CHOP_SIN0*dir.y,RIVER_CHOP_SIN0*dir.x+RIVER_CHOP_COS0*dir.y);
  slope+=u*(RIVER_CHOP_AMP0*s*RIVER_CHOP_K0*cos(RIVER_CHOP_K0*dot(u,xz)-RIVER_CHOP_OMEGA0*t+RIVER_CHOP_PHASE0));}
  {let u=vec2<f32>(RIVER_CHOP_COS1*dir.x-RIVER_CHOP_SIN1*dir.y,RIVER_CHOP_SIN1*dir.x+RIVER_CHOP_COS1*dir.y);
  slope+=u*(RIVER_CHOP_AMP1*s*RIVER_CHOP_K1*cos(RIVER_CHOP_K1*dot(u,xz)-RIVER_CHOP_OMEGA1*t+RIVER_CHOP_PHASE1));}
  {let u=vec2<f32>(RIVER_CHOP_COS2*dir.x-RIVER_CHOP_SIN2*dir.y,RIVER_CHOP_SIN2*dir.x+RIVER_CHOP_COS2*dir.y);
  slope+=u*(RIVER_CHOP_AMP2*s*RIVER_CHOP_K2*cos(RIVER_CHOP_K2*dot(u,xz)-RIVER_CHOP_OMEGA2*t+RIVER_CHOP_PHASE2));}
  return slope;
}
