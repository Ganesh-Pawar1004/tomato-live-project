import { execute } from "../services/get-riders-offers-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("get-riders-offers-controller", execute);
