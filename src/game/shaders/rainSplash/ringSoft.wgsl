  let sRingW=max(0.15,1.5*fwidth(sD));
  let sRing=1.0-smoothstep(0.0,sRingW,abs(sD-(0.3+0.7*input.splashPhase)));
