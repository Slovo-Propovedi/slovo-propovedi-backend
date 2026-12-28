import { NotFoundException, RequestMethod } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { createZodValidationPipe } from 'nestjs-zod';
import { AuthGuard } from 'src/auth/guard/auth.guard';
import { RolesGuard } from 'src/auth/guard/roles.guard';
import { UsersService } from 'src/users/users.service';
import { UserRole } from 'src/users/user-role.enum';
import { PreacherController } from './preacher.controller';
import { PreacherService } from './preacher.service';
import { CreatePreacherDto } from './dto/create-preacher.dto';
import { UpdatePreacherDto } from './dto/update-preacher.dto';
import { FindAllPreachersQueryDto } from './dto/find-all-preachers-query.dto';
import { PreacherResponseDto } from './dto/preacher-response.dto';
import { AllPreachersResponseDto } from './dto/all-preachers-response.dto';
import { StatusPreacherResponseDto } from './dto/status-preacher-response.dto';

const PREACHER_ID = '019b8000-0000-7000-8000-000000000001';
const PROJECTION = {
  id: PREACHER_ID,
  name: 'Иван Иванов',
  avatar: null,
};

describe('PreacherController', () => {
  let controller: PreacherController;
  let service: {
    findAll: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    remove: jest.Mock;
  };

  const handlerOf = (name: string) =>
    (PreacherController.prototype as unknown as Record<string, unknown>)[
      name
    ] as (...args: unknown[]) => unknown;

  beforeEach(async () => {
    service = {
      findAll: jest
        .fn()
        .mockResolvedValue({ preachers: [PROJECTION], count: 1 }),
      findOne: jest.fn().mockResolvedValue(PROJECTION),
      create: jest.fn().mockResolvedValue(PROJECTION),
      update: jest.fn().mockResolvedValue({ status: 'success' }),
      remove: jest.fn().mockResolvedValue({ status: 'success' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PreacherController],
      providers: [
        { provide: PreacherService, useValue: service },
        { provide: JwtService, useValue: {} },
        { provide: UsersService, useValue: {} },
      ],
    }).compile();

    controller = module.get<PreacherController>(PreacherController);
  });

  it('should be defined and mounted at /preachers', () => {
    expect(controller).toBeDefined();
    expect(Reflect.getMetadata('path', PreacherController)).toBe('preachers');
  });

  it('declares exactly the five CRUD/search routes and NO findSermons route', () => {
    expect(Reflect.getMetadata('method', handlerOf('create'))).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata('method', handlerOf('findAll'))).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata('method', handlerOf('findOne'))).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata('method', handlerOf('update'))).toBe(
      RequestMethod.PATCH,
    );
    expect(Reflect.getMetadata('method', handlerOf('remove'))).toBe(
      RequestMethod.DELETE,
    );

    expect(Reflect.getMetadata('path', handlerOf('findOne'))).toBe(':id');
    expect(Reflect.getMetadata('path', handlerOf('update'))).toBe(':id');
    expect(Reflect.getMetadata('path', handlerOf('remove'))).toBe(':id');

    expect(
      (PreacherController.prototype as Record<string, unknown>).findSermons,
    ).toBeUndefined();
    expect(
      (PreacherController.prototype as Record<string, unknown>)[
        'findSermonsByPreacher'
      ],
    ).toBeUndefined();

    // @Get() must precede @Get(':id') so static segments are never captured.
    const prototypeMethods = Object.getOwnPropertyNames(
      PreacherController.prototype,
    );
    expect(prototypeMethods.indexOf('findAll')).toBeGreaterThan(-1);
    expect(prototypeMethods.indexOf('findAll')).toBeLessThan(
      prototypeMethods.indexOf('findOne'),
    );
  });

  it('protects create/update/remove with AuthGuard + RolesGuard (admin, moderator) and leaves GET routes public', () => {
    for (const name of ['create', 'update', 'remove']) {
      const handler = handlerOf(name);
      expect(Reflect.getMetadata('__guards__', handler)).toEqual([
        AuthGuard,
        RolesGuard,
      ]);
      expect(Reflect.getMetadata('roles', handler)).toEqual([
        UserRole.Admin,
        UserRole.Moderator,
      ]);
    }

    for (const name of ['findAll', 'findOne']) {
      expect(
        Reflect.getMetadata('__guards__', handlerOf(name)),
      ).toBeUndefined();
      expect(Reflect.getMetadata('roles', handlerOf(name))).toBeUndefined();
    }
  });

  it('binds the expected @ZodResponse DTOs to every route', () => {
    expect(
      Reflect.getMetadata('ZOD_SERIALIZER_DTO_OPTIONS', handlerOf('create')),
    ).toBe(PreacherResponseDto);
    expect(
      Reflect.getMetadata('ZOD_SERIALIZER_DTO_OPTIONS', handlerOf('findAll')),
    ).toBe(AllPreachersResponseDto);
    expect(
      Reflect.getMetadata('ZOD_SERIALIZER_DTO_OPTIONS', handlerOf('findOne')),
    ).toBe(PreacherResponseDto);
    expect(
      Reflect.getMetadata('ZOD_SERIALIZER_DTO_OPTIONS', handlerOf('update')),
    ).toBe(StatusPreacherResponseDto);
    expect(
      Reflect.getMetadata('ZOD_SERIALIZER_DTO_OPTIONS', handlerOf('remove')),
    ).toBe(StatusPreacherResponseDto);
  });

  it('uses Zod DTOs for @Param()/@Query()/@Body() so strictSchemaDeclaration accepts every route', () => {
    const StrictZodValidationPipe = createZodValidationPipe({
      strictSchemaDeclaration: true,
    });
    const strictPipe = new StrictZodValidationPipe();

    const cases: Array<{
      method: string;
      paramIndex: number;
      value: Record<string, unknown>;
    }> = [
      { method: 'findOne', paramIndex: 0, value: { id: PREACHER_ID } },
      { method: 'remove', paramIndex: 0, value: { id: PREACHER_ID } },
      { method: 'update', paramIndex: 0, value: { id: PREACHER_ID } },
      { method: 'update', paramIndex: 1, value: { name: 'Иван' } },
      { method: 'findAll', paramIndex: 0, value: { search: 'Иван' } },
      { method: 'create', paramIndex: 0, value: { name: 'Иван' } },
    ];

    for (const { method, paramIndex, value } of cases) {
      const paramTypes: unknown[] = Reflect.getMetadata(
        'design:paramtypes',
        PreacherController.prototype,
        method,
      );
      expect(paramTypes.length).toBeGreaterThan(paramIndex);
      const metatype = paramTypes[paramIndex];
      expect(
        strictPipe.transform(value, {
          type: 'custom',
          metatype,
          data: undefined,
        } as never),
      ).toBeDefined();
    }
  });

  it('delegates findAll forwarding optional search (and undefined when omitted)', async () => {
    await controller.findAll(
      Object.assign(new FindAllPreachersQueryDto(), { search: 'Иванов' }),
    );
    expect(service.findAll).toHaveBeenCalledWith('Иванов');

    await controller.findAll(new FindAllPreachersQueryDto());
    expect(service.findAll).toHaveBeenCalledWith(undefined);
    expect(await controller.findAll({} as FindAllPreachersQueryDto)).toEqual({
      preachers: [PROJECTION],
      count: 1,
    });
  });

  it('delegates findOne with params.id and propagates NotFoundException', async () => {
    await expect(controller.findOne({ id: PREACHER_ID })).resolves.toEqual(
      PROJECTION,
    );
    expect(service.findOne).toHaveBeenCalledWith(PREACHER_ID);

    service.findOne.mockRejectedValueOnce(new NotFoundException());
    await expect(
      controller.findOne({ id: PREACHER_ID }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('delegates create to the service', async () => {
    const body = { name: 'Иван Иванов' } as CreatePreacherDto;

    await expect(controller.create(body)).resolves.toEqual(PROJECTION);
    expect(service.create).toHaveBeenCalledWith(body);
  });

  it('delegates update with params.id and body', async () => {
    const body = { name: 'Пётр' } as UpdatePreacherDto;

    await expect(controller.update({ id: PREACHER_ID }, body)).resolves.toEqual(
      {
        status: 'success',
      },
    );
    expect(service.update).toHaveBeenCalledWith(PREACHER_ID, body);
  });

  it('delegates remove with params.id', async () => {
    await expect(controller.remove({ id: PREACHER_ID })).resolves.toEqual({
      status: 'success',
    });
    expect(service.remove).toHaveBeenCalledWith(PREACHER_ID);
  });
});
