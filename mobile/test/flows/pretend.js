// asks the stand-in server's pretend Mac for something: DO = what, REST = more of it (JSON)
const r = http.post(SERVER + '/test/mac', { body: JSON.stringify(Object.assign({ email: 'maya@tcu.edu', do: DO }, typeof REST === 'string' && REST ? JSON.parse(REST.replace('IN2DAYS', new Date(Date.now() + 2 * 86400000).toISOString())) : {})), headers: { 'content-type': 'application/json' } });
const d = json(r.body);
if (!d.ok) throw new Error(r.body);
output.letters = d.letters || '';
output.took = d.took && d.took[0] ? d.took[0].text : '';
output.heard = d.orders && d.orders[0] ? d.orders[0].text : '';
