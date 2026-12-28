import { createWager, listWagers } from '../_lib/wagers.js';

export const onRequestGet = ({ request, env }) => listWagers(request, env);
export const onRequestPost = ({ request, env }) => createWager(request, env);
