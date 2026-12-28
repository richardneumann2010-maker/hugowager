import { sessionResponse } from '../_lib/auth.js';

export const onRequestGet = ({ request, env }) => sessionResponse(request, env);
