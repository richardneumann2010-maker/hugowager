import { grantModerator, listModerators } from '../_lib/tickets.js';

export const onRequestGet = ({ request, env }) => listModerators(request, env);
export const onRequestPost = ({ request, env }) => grantModerator(request, env);
