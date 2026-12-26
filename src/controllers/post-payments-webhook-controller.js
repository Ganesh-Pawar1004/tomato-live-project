import { execute } from "../services/post-payments-webhook-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("post-payments-webhook-controller", execute);
