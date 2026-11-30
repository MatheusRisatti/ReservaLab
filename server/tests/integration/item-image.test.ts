import request from 'supertest';
import { Role } from '@prisma/client';
import { app } from '../../src/app.js';
import { prisma } from '../../src/services/prisma.js';
import { generateToken } from '../../src/utils/token.js';

jest.mock('../../src/services/prisma.js', () => ({
  prisma: {
    item: { findUnique: jest.fn() },
    itemImage: {
      upsert: jest.fn(),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
    },
  },
}));

const mockedPrisma = prisma as unknown as {
  item: { findUnique: jest.Mock };
  itemImage: { upsert: jest.Mock; findUnique: jest.Mock; deleteMany: jest.Mock };
};

const adminToken = generateToken({
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  email: 'admin@reservalab.com',
  role: Role.ADMIN,
});

const userToken = generateToken({
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  email: 'user@reservalab.com',
  role: Role.USER,
});

const itemId = '33333333-3333-4333-8333-333333333333';
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('conteudo')]);

describe('Imagem do equipamento', () => {
  beforeEach(() => jest.clearAllMocks());

  it('admin envia PNG válido e a imagem é salva (upsert)', async () => {
    mockedPrisma.item.findUnique.mockResolvedValue({ id: itemId });
    mockedPrisma.itemImage.upsert.mockResolvedValue({ updated_at: new Date().toISOString() });

    const res = await request(app)
      .put(`/api/admin/items/${itemId}/image`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'image/png')
      .send(png);

    expect(res.status).toBe(200);
    expect(mockedPrisma.itemImage.upsert).toHaveBeenCalledTimes(1);
  });

  it('rejeita arquivo que declara PNG mas não tem assinatura PNG', async () => {
    const res = await request(app)
      .put(`/api/admin/items/${itemId}/image`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('isto nao e um png'));

    expect(res.status).toBe(400);
    expect(mockedPrisma.itemImage.upsert).not.toHaveBeenCalled();
  });

  it('retorna 404 ao enviar imagem para equipamento inexistente', async () => {
    mockedPrisma.item.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .put(`/api/admin/items/${itemId}/image`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'image/png')
      .send(png);

    expect(res.status).toBe(404);
  });

  it('bloqueia usuário comum no upload', async () => {
    const res = await request(app)
      .put(`/api/admin/items/${itemId}/image`)
      .set('Authorization', `Bearer ${userToken}`)
      .set('Content-Type', 'image/png')
      .send(png);

    expect(res.status).toBe(403);
  });

  it('serve a imagem publicamente com tipo e cache corretos', async () => {
    mockedPrisma.itemImage.findUnique.mockResolvedValue({ data: png, mime_type: 'image/png' });

    const res = await request(app).get(`/api/items/${itemId}/image`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect(res.headers['cache-control']).toContain('max-age');
  });

  it('retorna 404 quando o equipamento não tem imagem', async () => {
    mockedPrisma.itemImage.findUnique.mockResolvedValue(null);

    const res = await request(app).get(`/api/items/${itemId}/image`);

    expect(res.status).toBe(404);
  });

  it('remove a imagem e responde 204; 404 se não existir', async () => {
    mockedPrisma.itemImage.deleteMany.mockResolvedValueOnce({ count: 1 });
    const ok = await request(app)
      .delete(`/api/admin/items/${itemId}/image`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(ok.status).toBe(204);

    mockedPrisma.itemImage.deleteMany.mockResolvedValueOnce({ count: 0 });
    const missing = await request(app)
      .delete(`/api/admin/items/${itemId}/image`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(missing.status).toBe(404);
  });
});

describe('Limite de tamanho da imagem', () => {
  it('responde 413 para arquivo acima de 2 MB', async () => {
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(3 * 1024 * 1024)]);
    const res = await request(app)
      .put(`/api/admin/items/${itemId}/image`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'image/png')
      .send(big);

    expect(res.status).toBe(413);
  });
});
