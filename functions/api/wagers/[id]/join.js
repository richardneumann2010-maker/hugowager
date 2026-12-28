import { joinWager } from '../../../_lib/wagers.js';

export const onRequestPost = ({ request, env, params }) => joinWager(request, env, params.id);
