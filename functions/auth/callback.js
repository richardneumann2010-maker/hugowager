import { finishLogin } from '../_lib/auth.js';

export const onRequestGet = ({ request, env }) => finishLogin(request, env);
