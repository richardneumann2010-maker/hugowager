import { getChat, sendChatMessage } from '../../../_lib/chat.js';

export const onRequestGet = ({ request, env, params }) => getChat(request, env, params.id);
export const onRequestPost = ({ request, env, params }) => sendChatMessage(request, env, params.id);
