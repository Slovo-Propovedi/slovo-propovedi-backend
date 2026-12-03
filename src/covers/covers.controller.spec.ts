import { NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { type Response } from 'express';
import { AuthGuard } from '../auth/guard/auth.guard';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guard/roles.guard';
import { UserRole } from '../users/user-role.enum';
import { UsersService } from '../users/users.service';
import { CoversController } from './covers.controller';
import { CoversService } from './covers.service';

const COVER = {
  id: 'cover-1',
  fileName: 'cover.jpg',
  fileUrl: 'https://files.test/files/cover.jpg',
  label: null,
  primaryColor: '#111111',
  bottomColor: '#222222',
  blurhash: 'blurhash',
  fileUploadedAt: '2026-12-01T08:30:00.000Z',
  createdAt: '2026-12-03T10:00:00.000Z',
};

describe('CoversController', () => {
  let controller: CoversController;
  let service: {
    create: jest.Mock;
    findAll: jest.Mock;
    findByFileName: jest.Mock;
    findOne: jest.Mock;
    recalculate: jest.Mock;
    update: jest.Mock;
  };

  beforeEach(async () => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findByFileName: jest.fn(),
      findOne: jest.fn(),
      recalculate: jest.fn(),
      update: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CoversController],
      providers: [
        { provide: CoversService, useValue: service },
        // AuthGuard is referenced by @UseGuards and needs these to construct.
        { provide: JwtService, useValue: {} },
        { provide: UsersService, useValue: {} },
      ],
    }).compile();

    controller = module.get<CoversController>(CoversController);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('responds 201 when a cover is created and 200 when it already exists', async () => {
    const response = { status: jest.fn() } as unknown as Response;
    service.create
      .mockResolvedValueOnce({ cover: COVER, created: true })
      .mockResolvedValueOnce({ cover: COVER, created: false });

    await expect(
      controller.create({ fileName: 'cover.jpg' }, response),
    ).resolves.toEqual(COVER);
    expect(response.status).toHaveBeenLastCalledWith(201);

    await controller.create({ fileName: 'cover.jpg' }, response);
    expect(response.status).toHaveBeenLastCalledWith(200);
  });

  it('404s for an unknown cover on GET /covers/:id', async () => {
    service.findOne.mockResolvedValue(null);

    await expect(controller.findOne({ id: 'missing' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns the cover for GET /covers/:id', async () => {
    service.findOne.mockResolvedValue(COVER);

    await expect(controller.findOne({ id: COVER.id })).resolves.toEqual(COVER);
  });

  it('returns the cover for GET /covers/by-file/:fileName and 404s when absent', async () => {
    service.findByFileName
      .mockResolvedValueOnce(COVER)
      .mockResolvedValueOnce(null);

    await expect(
      controller.findByFileName({ fileName: COVER.fileName }),
    ).resolves.toEqual(COVER);
    expect(service.findByFileName).toHaveBeenCalledWith(COVER.fileName);

    await expect(
      controller.findByFileName({ fileName: 'missing.jpg' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns a covers page and delegates the query to the service', async () => {
    const page = {
      items: [COVER],
      total: 1,
      limit: 30,
      offset: 0,
    };
    service.findAll.mockResolvedValue(page);

    await expect(controller.findAll({ limit: 30, offset: 0 })).resolves.toEqual(
      page,
    );
    expect(service.findAll).toHaveBeenCalledWith({ limit: 30, offset: 0 });

    service.findAll.mockResolvedValue({ ...page, total: 0 });
    await controller.findAll({
      limit: 10,
      offset: 5,
      query: 'Пасха',
      sortBy: 'name',
    });
    expect(service.findAll).toHaveBeenLastCalledWith({
      limit: 10,
      offset: 5,
      query: 'Пасха',
      sortBy: 'name',
    });
  });

  it('delegates recalculate with the requested components', async () => {
    service.recalculate.mockResolvedValue(COVER);

    await controller.recalculate(
      { id: COVER.id },
      { blurhashComponents: { linear: true, x: 3, y: 3 } },
    );

    expect(service.recalculate).toHaveBeenCalledWith(COVER.id, {
      linear: true,
      x: 3,
      y: 3,
    });
  });

  it('delegates update to the service, including a BlurHash', async () => {
    service.update.mockResolvedValue(COVER);

    await controller.update(
      { id: COVER.id },
      { bottomColor: '#abcdef', blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' },
    );

    expect(service.update).toHaveBeenCalledWith(COVER.id, {
      bottomColor: '#abcdef',
      blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
    });
  });

  it('protects mutations with AuthGuard + RolesGuard for admins and moderators', () => {
    const reflector = new Reflector();

    for (const handler of [
      controller.create,
      controller.update,
      controller.recalculate,
    ]) {
      expect(reflector.get(ROLES_KEY, handler)).toEqual([
        UserRole.Admin,
        UserRole.Moderator,
      ]);
      const guards = reflector.get<unknown[]>('__guards__', handler);
      expect(guards).toContain(AuthGuard);
      expect(guards).toContain(RolesGuard);
    }
  });

  it('keeps GET /covers, GET /covers/:id and GET /covers/by-file/:fileName public', () => {
    const reflector = new Reflector();

    for (const handler of [
      controller.findAll,
      controller.findOne,
      controller.findByFileName,
    ]) {
      expect(reflector.get(ROLES_KEY, handler)).toBeUndefined();
      expect(reflector.get('__guards__', handler)).toBeUndefined();
    }
  });
});
