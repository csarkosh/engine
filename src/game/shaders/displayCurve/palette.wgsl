const PALETTE_DENSITY_SCALE:f32=${densityScale};
const PALETTE_SATURATION_SCALE:f32=${saturationScale};
const RED_HUE_FROM:f32=${redHueFrom};
const RED_HUE_TO:f32=${redHueTo};
fn paletteLuma(c:vec3<f32>)->f32{
  return dot(c,vec3<f32>(0.2126,0.7152,0.0722));
}
fn paletteBand(c:vec3<f32>,mask:f32,tintColour:vec3<f32>,amount:vec2<f32>)->vec3<f32>{
  let l=paletteLuma(c);
  let tinted=mix(c,tintColour*l,amount.x*PALETTE_DENSITY_SCALE);
  let grey=vec3<f32>(paletteLuma(tinted));
  let sat=mix(grey,tinted,1.0+amount.y*PALETTE_SATURATION_SCALE);
  return mix(c,sat,mask);
}
fn gradePalette(shown:vec3<f32>)->vec3<f32>{
  let paintShadowTint=${gradeBlock}.gradePaintShadows.rgb;
  let paintShadowAmount=vec2<f32>(${gradeBlock}.gradePaintShadows.a,${gradeBlock}.gradePaintSaturations.x);
  let paintMidtoneTint=${gradeBlock}.gradePaintMidtones.rgb;
  let paintMidtoneAmount=vec2<f32>(${gradeBlock}.gradePaintMidtones.a,${gradeBlock}.gradePaintSaturations.y);
  let paintHighlightTint=${gradeBlock}.gradePaintHighlights.rgb;
  let paintHighlightAmount=vec2<f32>(${gradeBlock}.gradePaintHighlights.a,${gradeBlock}.gradePaintSaturations.z);
  let paintSaturation=${gradeBlock}.gradePaintSaturations.w;
  let paintCurve=${gradeBlock}.gradePaintCurve.xy;
  let paintKeepWarm=${gradeBlock}.gradePaintCurve.z;
  let paintWarmSaturation=${gradeBlock}.gradePaintCurve.w;
  let paintLift=${gradeBlock}.gradePaintLift.rgb;
  let paintKeepRed=${gradeBlock}.gradePaintLift.w;
  let shownNonNegative=max(shown,vec3<f32>(0.0));
  var c=shownNonNegative*shownNonNegative;
  let l=paletteLuma(c);
  let shadowMask=1.0-smoothstep(0.0,0.35,l);
  let highlightMask=smoothstep(0.55,1.0,l);
  let midMask=1.0-shadowMask-highlightMask;
  let warm=smoothstep(0.08,0.45,c.r-max(c.g,c.b));
  let paintRed=paintKeepRed*smoothstep(RED_HUE_FROM,RED_HUE_TO,(c.b-c.g)/max(c.r-min(c.g,c.b),1.0e-5))*max(c.r-max(c.g,c.b),0.0);
  c=c-vec3<f32>(paintRed,0.0,0.0);
  let paintKept=1.0-paintKeepWarm*smoothstep(0.08,0.45,c.r-max(c.g,c.b));
  c=paletteBand(c,shadowMask*paintKept,paintShadowTint,paintShadowAmount);
  c=paletteBand(c,midMask*paintKept,paintMidtoneTint,paintMidtoneAmount);
  c=paletteBand(c,highlightMask*paintKept,paintHighlightTint,paintHighlightAmount);
  c=mix(vec3<f32>(paletteLuma(c)),c,1.0+paintSaturation*paintKept);
  let paintLuma=paletteLuma(c);
  let paintLit=smoothstep(0.02,0.25,paintLuma)*(1.0-smoothstep(0.55,0.9,paintLuma));
  c=clamp(c+(c-paintCurve.y)*(paintCurve.x-1.0)*paintLit*paintKept,vec3<f32>(0.0),vec3<f32>(1.0));
  c=paintLift+c*(1.0-paintLift)+vec3<f32>(paintRed,0.0,0.0);
  c=max(c+(c-vec3<f32>(paletteLuma(c)))*(paintWarmSaturation*warm),vec3<f32>(0.0));
  return sqrt(clamp(c,vec3<f32>(0.0),vec3<f32>(1.0)));
}
