{
  let mP=input.worldPos;
  let mRel=mP.xz-marksInfo.xy;
  let mOut=max(abs(mRel.x),abs(mRel.y));
  if(mOut<marksInfo.z){
    let mUv=mP.xz*marksInfo.w;
    let mHere=textureSampleLevel(groundMarks,terrainSmp,mUv,0.0).rg;
    if(mHere.r+mHere.g>0.004){
      let mIn=1.0-smoothstep(0.9*marksInfo.z,marksInfo.z,mOut);
      let mA=textureSampleLevel(groundMarks,terrainSmp,mUv+vec2<f32>(marksTexel,0.0),0.0).rg;
      let mB=textureSampleLevel(groundMarks,terrainSmp,mUv-vec2<f32>(marksTexel,0.0),0.0).rg;
      let mC=textureSampleLevel(groundMarks,terrainSmp,mUv+vec2<f32>(0.0,marksTexel),0.0).rg;
      let mD=textureSampleLevel(groundMarks,terrainSmp,mUv-vec2<f32>(0.0,marksTexel),0.0).rg;
      let mPress=mHere.r*mIn;
      let mTorn=mHere.g*mIn;
      let mDepth=vec2<f32>((mA.r-mB.r)*0.35+(mA.g-mB.g),(mC.r-mD.r)*0.35+(mC.g-mD.g))*mIn;
      var mCol=surfaceAlbedo*mix(vec3<f32>(1.0),vec3<f32>(0.86,0.84,0.74),mPress*(1.0-mTorn));
      let mSoil=vec3<f32>(0.15,0.105,0.06)*mix(1.0,0.62,terrainWet);
      mCol=mix(mCol,mSoil,mTorn*0.88);
      surfaceAlbedo=mCol;
      N=normalize(N+vec3<f32>(mDepth.x,0.0,mDepth.y)*0.9);
      terrainRough=mix(terrainRough,mix(0.92,0.55,terrainWet),mTorn);
      terrainPaintW=max(terrainPaintW,mTorn);
    }
  }
}
