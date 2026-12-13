import { describe, it, expect } from 'vitest';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';

describe('AppController', () => {
  it('should return health status', () => {
    // Health response is a pure application concern; this test should not
    // bootstrap authentication, open a database connection, or require secrets.
    const controller = new AppController(new AppService());
    const result = controller.getHealth();

    expect(result.status).toBe('ok');
    expect(result.service).toBe('fables-flow-api');
    expect(result.timestamp).toBeDefined();
  });
});
