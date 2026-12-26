import { execute } from "../services/get-orders-by-id-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("get-orders-by-id-controller", execute);
