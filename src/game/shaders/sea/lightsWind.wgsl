let wWind=oceanWindDisplace(input.vOceanXZ);
let wWindSlopes=oceanWindSlopesAt(input.vOceanXZ,${pixel});
let wWindDrawn=wWindSlopes.drawn;
let wWindSlope=wWindSlopes.slope;
let wSurfaceHeight=wOceanHeight+wWind.y*wWindAmp*(1.0-input.vOceanSwellB.w);
