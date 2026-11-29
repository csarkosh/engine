  let seaBedHere=textureLoad(seaBed,vec2<i32>(position.xz),i32(seaRing),0).r;
  let seaBedCoarse=textureLoad(seaBed,vec2<i32>(position.xz-oceanCoarse/seaSpacing),i32(seaRing),0).r;
