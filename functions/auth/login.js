import { startLogin } from '../_lib/auth.js';

export const onRequestGet = ({ request, env }) => startLogin(request, env);
