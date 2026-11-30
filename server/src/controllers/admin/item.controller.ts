import { Request, Response } from 'express';
import { ReservationStatus } from '@prisma/client';
import { prisma } from '../../services/prisma.js';

export async function listAdminItems(_req: Request, res: Response): Promise<void> {
  const items = await prisma.item.findMany({
    orderBy: { name: 'asc' },
    include: {
      category: true,
      image: { select: { updated_at: true } },
      maintenance: {
        where: { end_date: null },
      },
    },
  });

  res.status(200).json({ items });
}

export async function createItem(req: Request, res: Response): Promise<void> {
  const { name, patrimony_code, category_id, quantity } = req.body;

  const categoryExists = await prisma.category.findUnique({
    where: { id: category_id },
  });

  if (!categoryExists) {
    res.status(404).json({ error: 'Categoria informada não encontrada' });
    return;
  }

  const existingPatrimony = await prisma.item.findUnique({
    where: { patrimony_code },
  });

  if (existingPatrimony) {
    res.status(409).json({ error: 'Já existe um equipamento cadastrado com este código de patrimônio' });
    return;
  }

  const item = await prisma.item.create({
    data: {
      name,
      patrimony_code,
      category_id,
      is_active: true,
      ...(quantity !== undefined ? { quantity } : {}),
    },
    include: {
      category: true,
      image: { select: { updated_at: true } },
    },
  });

  res.status(201).json({ item });
}

export async function updateItem(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const { name, category_id, is_active, quantity } = req.body;

  const item = await prisma.item.findUnique({
    where: { id },
  });

  if (!item) {
    res.status(404).json({ error: 'Equipamento não encontrado' });
    return;
  }

  if (category_id && category_id !== item.category_id) {
    const categoryExists = await prisma.category.findUnique({
      where: { id: category_id },
    });
    if (!categoryExists) {
      res.status(404).json({ error: 'Categoria informada não encontrada' });
      return;
    }
  }

  const updatedItem = await prisma.item.update({
    where: { id },
    data: {
      ...(name !== undefined && { name }),
      ...(category_id !== undefined && { category_id }),
      ...(is_active !== undefined && { is_active }),
      ...(quantity !== undefined && { quantity }),
    },
    include: {
      category: true,
      image: { select: { updated_at: true } },
    },
  });

  res.status(200).json({ item: updatedItem });
}

export async function updateItemQuantity(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const { quantity } = req.body as { quantity: number };

  const item = await prisma.item.findUnique({
    where: { id },
  });

  if (!item) {
    res.status(404).json({ error: 'Equipamento não encontrado' });
    return;
  }

  if (quantity < (item.quantity ?? 1)) {
    const activeLoansCount = await prisma.reservation.count({
      where: {
        item_id: id,
        status: ReservationStatus.ACTIVE_LOAN,
      },
    });

    if (quantity < activeLoansCount) {
      res.status(400).json({
        error: `Não é possível reduzir a quantidade para ${quantity} pois há ${activeLoansCount} unidade(s) atualmente emprestada(s)`,
      });
      return;
    }
  }

  const updatedItem = await prisma.item.update({
    where: { id },
    data: { quantity },
    include: {
      category: true,
      image: { select: { updated_at: true } },
    },
  });

  res.status(200).json({ item: updatedItem });
}

export async function toggleItemStatus(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const { is_active } = req.body;

  const item = await prisma.item.findUnique({
    where: { id },
  });

  if (!item) {
    res.status(404).json({ error: 'Equipamento não encontrado' });
    return;
  }

  const updatedItem = await prisma.item.update({
    where: { id },
    data: { is_active },
    include: {
      category: true,
      image: { select: { updated_at: true } },
    },
  });

  res.status(200).json({ item: updatedItem });
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function uploadItemImage(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const body = req.body as unknown;

  if (!Buffer.isBuffer(body) || body.length === 0) {
    res.status(400).json({ error: 'Envie um arquivo PNG (Content-Type: image/png)' });
    return;
  }

  // Confere a assinatura real do arquivo, pois o Content-Type pode ser forjado
  if (body.length < PNG_SIGNATURE.length || !body.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    res.status(400).json({ error: 'O arquivo enviado não é um PNG válido' });
    return;
  }

  const item = await prisma.item.findUnique({ where: { id } });

  if (!item) {
    res.status(404).json({ error: 'Equipamento não encontrado' });
    return;
  }

  const image = await prisma.itemImage.upsert({
    where: { item_id: id },
    create: { item_id: id, data: body, mime_type: 'image/png' },
    update: { data: body, mime_type: 'image/png' },
    select: { updated_at: true },
  });

  res.status(200).json({ image });
}

export async function deleteItemImage(req: Request, res: Response): Promise<void> {
  const { id } = req.params;

  const deleted = await prisma.itemImage.deleteMany({ where: { item_id: id } });

  if (deleted.count === 0) {
    res.status(404).json({ error: 'Este equipamento não possui imagem' });
    return;
  }

  res.status(204).send();
}
