import { execute } from "../services/post-orders-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("post-orders-controller", execute);
