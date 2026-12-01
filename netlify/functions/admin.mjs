import {makeAdminHandler} from '../lib/admin-api.mjs';
import {verifyAdmin} from '../lib/admin-auth.mjs';
import {makeFirestore} from '../lib/firestore.mjs';
// No development login or mock adapter is imported by the deployed function.
export default makeAdminHandler({verify:verifyAdmin,storeFactory:makeFirestore});
