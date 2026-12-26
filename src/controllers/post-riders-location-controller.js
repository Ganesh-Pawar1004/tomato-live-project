import { execute } from "../services/post-riders-location-service.js";
import { loggedController } from "../utilities/logged-controller.js";
export const controller = loggedController("post-riders-location-controller", execute);
