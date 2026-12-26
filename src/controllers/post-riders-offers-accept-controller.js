import { execute } from "../services/post-riders-offers-accept-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("post-riders-offers-accept-controller", execute);
