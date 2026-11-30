  let seaBedHere=max(textureLoad(seaBed,vec2<i32>(position.xz),i32(seaRing),0).r,0.0);
  let seaBedCoarse=max(textureLoad(seaBed,vec2<i32>(position.xz-oceanCoarse/seaSpacing),i32(seaRing),0).r,0.0);
