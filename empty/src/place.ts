/**
 * Importing this registers the coast the empty game is played on: the plain coast of `coast.ts`'s register (`registerOlympic(null)`), or, where the dev and measure switch
 * `?valleys=1` is on (`measure.ts`), the engine's coast with valleys opted in. A page and a worker each import it before the world is read or prepared; the switch is
 * off unless the query says so, and then this is what `coast.ts` is. `coast.ts` itself is not touched by the switch.
 */
import { registerOlympic } from "@csarkosh/engine/sim/olympic";
import { valleysOn } from "./measure.js";

if (valleysOn()) registerOlympic({ tunables: {}, shapeD: (_s, _x, _z, _u, _uDz, base) => base, valleys: {} });
else registerOlympic(null);
