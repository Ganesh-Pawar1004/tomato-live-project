import { execute } from "../services/post-support-ask-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("post-support-ask-controller", execute);
