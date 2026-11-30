
var rSkyCol=environmentRadiance;
{
  // The tree line is read along a calmer surface than the ripples' own: from a few metres on, the ripples' slopes are damped by RIVER_TREE_CALM, so that the far bank's mass is whole in the water and only its edge is broken.
  let rRay=reflect(-V,normalize(mix(N,vec3<f32>(0.0,1.0,0.0),RIVER_TREE_CALM*smoothstep(RIVER_TREE_CALM_FROM,RIVER_TREE_CALM_TO,rDist))));
  let rH=max(length(rRay.xz),1.0e-4);
  let rRayDir=rRay.xz/rH;
  var rAcrossK=rRayDir.x*(-rTan.y)+rRayDir.y*rTan.x;
  let rSideSign=select(-1.0,1.0,rAcrossK>=0.0);
  rAcrossK=max(abs(rAcrossK),0.05);
  // A river's mass is the trees of the bank the ray looks at, bin by bin past its top (the sim's own forest, `riverTrees.ts`), each a tangent of its height over its distance along the ray; an estuary's is the hills' line over
  // the basin's bank. Both are read and blended by how much of a river the vertex is (`vRG.z`, which runs between stations), so that no edge of a triangle shows where one gives way to the other.
  let rRiverW=clamp(input.vRG.z,0.0,1.0);
  let rBankTopR=select(input.vRJ.z,input.vRJ.w,rSideSign>0.0);
  let rToBankR=max(rBankTopR-rSideSign*input.vRA.y,0.5);
  let rSkyR=riverTreeSky(select(input.vRH,input.vRI,rSideSign>0.0),select(input.vRJ.x,input.vRJ.y,rSideSign>0.0),rToBankR,rAcrossK);
  let rOccR=(1.0-smoothstep(rSkyR*(1.0-RIVER_TREE_EDGE),rSkyR*(1.0+RIVER_TREE_EDGE)+0.03,rRay.y/rH))*step(0.0,rRay.y);
  let rBankTopE=select(input.vRB.y+input.vRB.z,input.vRC.y+input.vRC.z,input.vRC.w>0.0);
  let rToBankE=max(rBankTopE-rSideSign*input.vRA.x,0.5);
  let rSkyE=RIVER_TREE_ESTUARY/(rToBankE/rAcrossK+RIVER_TREE_SETBACK);
  let rOccE=(1.0-smoothstep(rSkyE-RIVER_TREE_SOFT,rSkyE+RIVER_TREE_SOFT,rRay.y/rH))*step(0.0,rRay.y)*RIVER_TREE_ESTUARY_SHARE;
  rSkyCol=mix(environmentRadiance,material.riverShade*mix(1.0,RIVER_TREE_DARK,rRiverW),mix(rOccE,rOccR,rRiverW)*material.riverShadeOn);
}
// What the blend needs: the reflection by its Fresnel, the body by what the water takes of the light, the sun's glint, over the ground that shows through the rest.
rSkyCol*=mix(RIVER_SEA_SKY,1.0,rRiverShare);
// The far water's body is the deep river's, dark: the lit shallows' light fades out with the distance as the ripples do.
let rBodyFar=mix(1.0,RIVER_BODY_FAR,smoothstep(RIVER_FAR_FROM,RIVER_FAR_TO,rDist));
var rCol=(rF*rSkyCol+(1.0-rF)*(1.0-rTrans)*(finalIrradiance+directDiffuse)*rBodyFar+finalSpecularScaled)/rAlphaBase;
let rFoamCol=vec3<f32>(RIVER_FOAM_LIGHT)*(0.55*dot(environmentRadiance,vec3<f32>(0.3333))+0.10)*vec3<f32>(1.0,0.99,0.96);
rCol=mix(rCol,rFoamCol,rFoam);
rCol=mix(rCol,vec3<f32>(0.012,0.014,0.011)+rSkyCol*0.06,rWet*0.8);
rCol=mix(rCol,rFoamCol,rFleck*rAlphaCut);
color=rCol;
