import { execute } from "../services/post-eval-actors-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("post-eval-actors-controller", execute);
