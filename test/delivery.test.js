import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryAddress, normalizeMobile, normalizeLocation } from '../src/delivery.js';
const sample = {name:'A. Kumar',phone:'9876543210',address:'12, Gandhi Street',area:'Sellur',city:'Madurai',state:'Tamil Nadu',pin:'625001'};
test('normalizes Indian mobile prefixes and rejects invalid numbers',()=>{
 for(const n of ['9876543210','+91 9876543210','919876543210','09876543210','98765-43210']) assert.equal(normalizeMobile(n),'9876543210');
 for(const n of ['1234567890','999999999','99999999999','+1 9876543210','abc','++++++++++','(123) 4567890']) assert.throws(()=>normalizeMobile(n),{status:400});
});
test('requires name, mobile, house/street, area, city, state, PIN',()=>{
 for(const field of ['name','phone','address','area','city','state','pin']) {assert.throws(()=>deliveryAddress({...sample,[field]:' '}),{status:400});}
 for(const patch of [{name:'1234'},{pin:'000001'},{pin:'62500'},{city:'12345'},{state:'Unknown'},{email:'abc'}]) assert.throws(()=>deliveryAddress({...sample,...patch}),{status:400});
});
test('preserves Unicode addresses, optional email and notes',()=>{
 const result=deliveryAddress({...sample,name:'தமிழ் குமார்',area:'செல்லூர்',state:'tamil nadu'});
 assert.equal(result.area,'செல்லூர்');assert.equal(result.state,'Tamil Nadu');assert.equal(result.email,'');assert.equal(result.instructions,'');assert.ok(!('location' in result));
});
test('validates optional coordinate values and stores accuracy',()=>{
 const location={latitude:9.9252,longitude:78.1198,accuracy:12.4};
 assert.deepEqual(deliveryAddress({...sample,location}).location,{...location,accuracy:12});
 for(const v of [{...location,latitude:91},{...location,longitude:181},{...location,accuracy:-1},{...location,latitude:'9.9'},[]]) assert.throws(()=>normalizeLocation(v),{status:400});
 assert.equal(normalizeLocation(null),undefined);
});
