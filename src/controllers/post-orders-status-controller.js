import { execute } from "../services/post-orders-status-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("post-orders-status-controller", execute);
