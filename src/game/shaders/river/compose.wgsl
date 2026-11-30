
var rSkyCol=environmentRadiance;
{
  // The tree line is read along a calmer surface than the ripples' own: from a few metres on, the ripples' slopes are damped by RIVER_TREE_CALM, so that the far bank's mass is whole in the water and only its edge is broken.
  let rRay=reflect(-V,normalize(mix(N,vec3<f32>(0.0,1.0,0.0),RIVER_TREE_CALM*smoothstep(RIVER_TREE_CALM_FROM,RIVER_TREE_CALM_TO,rDist))));
  let rH=max(length(rRay.xz),1.0e-4);
  let rRayDir=rRay.xz/rH;
  var rAcrossK=rRayDir.x*(-rTan.y)+rRayDir.y*rTan.x;
  let rSideSign=select(-1.0,1.0,rAcrossK>=0.0);
  rAcrossK=max(abs(rAcrossK),0.05);
  var rSky=0.0;
  var rShadeOcc=0.0;
  if(input.vRG.z>0.5){
    // A river: the trees of the bank the ray looks at, bin by bin past its top (the sim's own forest, `riverTrees.ts`), each a tangent of its height over its distance along the ray.
    let rBankTop=select(input.vRJ.z,input.vRJ.w,rSideSign>0.0);
    let rToBank=max(rBankTop-rSideSign*input.vRA.y,0.5);
    rSky=riverTreeSky(select(input.vRH,input.vRI,rSideSign>0.0),select(input.vRJ.x,input.vRJ.y,rSideSign>0.0),rToBank,rAcrossK);
    rShadeOcc=(1.0-smoothstep(rSky*(1.0-RIVER_TREE_EDGE),rSky*(1.0+RIVER_TREE_EDGE)+0.01,rRay.y/rH))*step(0.0,rRay.y);
    rSkyCol=mix(environmentRadiance,material.riverShade*RIVER_TREE_DARK,rShadeOcc*material.riverShadeOn);
  }else{
    // An estuary: the hills' line over the basin's bank, as it was.
    let rBankTop=select(input.vRB.y+input.vRB.z,input.vRC.y+input.vRC.z,input.vRC.w>0.0);
    let rToBank=max(rBankTop-rSideSign*input.vRA.x,0.5);
    rSky=RIVER_TREE_ESTUARY/(rToBank/rAcrossK+RIVER_TREE_SETBACK);
    rShadeOcc=(1.0-smoothstep(rSky-RIVER_TREE_SOFT,rSky+RIVER_TREE_SOFT,rRay.y/rH))*step(0.0,rRay.y)*RIVER_TREE_ESTUARY_SHARE;
    rSkyCol=mix(environmentRadiance,material.riverShade,rShadeOcc*material.riverShadeOn);
  }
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
