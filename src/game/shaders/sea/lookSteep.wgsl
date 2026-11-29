let wWindRipple=seaLookRipple(wWindAmp,wOceanFoam.y);
let wWindSteep=wWindRipple*oceanWindSlopeLimit(material.oceanWindDir.z,wOceanChop,wWindDrawn*wWindRipple*wWindRipple)*SEA_LOOK_STEEPER;
