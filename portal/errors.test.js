import test from 'node:test'
import assert from 'node:assert/strict'
import {errorMessage} from './errors.js'

test('offline requests give a reconnect instruction',()=>{
  for(const message of ['Failed to fetch','TypeError: Failed to fetch','Load failed','NetworkError when attempting to fetch resource.']){
    assert.equal(errorMessage({message},false),'No internet connection. Reconnect and try again.')
  }
})

test('unreachable server and validation errors remain distinct',()=>{
  assert.match(errorMessage(new TypeError('Failed to fetch'),true),/Check your internet connection/)
  assert.equal(errorMessage({message:'Farm limit is 12 acres.'},false),'Farm limit is 12 acres.')
})
