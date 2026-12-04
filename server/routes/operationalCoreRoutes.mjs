import express from "express";
import {createOperationalDomain} from "../services/operationalDomain.mjs";
import {createOperationalBoardRoutes} from "./operationalBoardRoutes.mjs";
import {createOperationalTaskRoutes} from "./operationalTaskRoutes.mjs";

// Composition entry for server.js. There is one domain/transaction pool for
// all Core HTTP routes. Keep this router unmounted until the remaining Core
// consumers (Meldestelle, lifecycle, ETB, workers) are switched together;
// mounting a subset over the old JSON writers would split authority.
export function createOperationalCoreRoutes({transaction,dataDir,domain=createOperationalDomain({transaction,dataDir}),permissions,getDefaultDueMinutes,onCommitted}){
  const router=express.Router();
  router.use(createOperationalBoardRoutes({domain,requireAuth:permissions.requireAuth,
    requireBoardEdit:permissions.requireBoardEdit,requireFreeUnitsEdit:permissions.requireFreeUnitsEdit,onCommitted}));
  router.use("/aufgaben",createOperationalTaskRoutes({domain,requireAuth:permissions.requireAuth,
    targetRoleOrSend:permissions.targetRoleOrSend,requireAufgabenEdit:permissions.requireAufgabenEdit,
    userRoleFromReq:permissions.userRoleFromReq,isPrimaryOnline:permissions.isPrimaryOnline,getDefaultDueMinutes,onCommitted}));
  return Object.freeze({domain,router});
}
