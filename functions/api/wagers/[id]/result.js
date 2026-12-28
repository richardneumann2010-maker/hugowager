import { reportResult } from '../../../_lib/wagers.js';

export const onRequestPost = ({ request, env, params }) => reportResult(request, env, params.id);
