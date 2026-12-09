  // The halo from its small target (a wide glow, `glowShrink`), read through a cubic B-spline in four linear reads, so no texel's edge shows.
  let haloSize=vec2<f32>(textureDimensions(halationSampler));
  let haloAt=tx(vUV)*haloSize-0.5;
  let haloCell=floor(haloAt);
  let haloF=haloAt-haloCell;
  let haloF2=haloF*haloF;
  let haloF3=haloF2*haloF;
  let haloW0=(-haloF3+3.0*haloF2-3.0*haloF+1.0)/6.0;
  let haloW1=(3.0*haloF3-6.0*haloF2+4.0)/6.0;
  let haloW2=(-3.0*haloF3+3.0*haloF2+3.0*haloF+1.0)/6.0;
  let haloW3=haloF3/6.0;
  let haloS0=haloW0+haloW1;
  let haloS1=haloW2+haloW3;
  let haloT0=(haloCell-0.5+haloW1/haloS0)/haloSize;
  let haloT1=(haloCell+1.5+haloW3/haloS1)/haloSize;
  let halo=(haloS0.y*(haloS0.x*textureSampleLevel(halationSampler,postSampler,vec2<f32>(haloT0.x,haloT0.y),0.0).rgb+haloS1.x*textureSampleLevel(halationSampler,postSampler,vec2<f32>(haloT1.x,haloT0.y),0.0).rgb)
    +haloS1.y*(haloS0.x*textureSampleLevel(halationSampler,postSampler,vec2<f32>(haloT0.x,haloT1.y),0.0).rgb+haloS1.x*textureSampleLevel(halationSampler,postSampler,vec2<f32>(haloT1.x,haloT1.y),0.0).rgb))*u.halationStrength;
  c=1.0-(1.0-c)*(1.0-clamp(halo,vec3<f32>(0.0),vec3<f32>(1.0)));
