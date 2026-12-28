import {
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreatePreacherDto } from './dto/create-preacher.dto';
import { UpdatePreacherDto } from './dto/update-preacher.dto';
import { PreacherEntity } from './entities/preacher.entity';
import {
  AllPreachersResponse,
  NormalizedPreacherResponse,
  StatusPreacherResponse,
} from './interfaces/interface';
import { CoversService } from 'src/covers/covers.service';
import { toPreacherResponse } from './preacher.mapper';
import { MinioService } from 'src/minio/minio.service';
import { AllSermonsResponse } from 'src/sermon/interfaces/interface';
import { SermonService } from 'src/sermon/sermon.service';
import { toInternalServerError } from 'src/shared/internal-error';

export interface PreacherSermonsQuery {
  take?: number;
  cursor?: string;
  page?: number;
  limit?: number;
}

/** Escapes LIKE metacharacters so a search term is matched literally. */
const escapeLikePattern = (value: string): string =>
  value.replace(/[!%_]/g, (character) => `!${character}`);

@Injectable()
export class PreacherService {
  private readonly logger = new Logger(PreacherService.name);

  constructor(
    @InjectRepository(PreacherEntity)
    private preacherRepository: Repository<PreacherEntity>,
    private readonly coversService: CoversService,
    private readonly minioService: MinioService,
    private readonly sermonService: SermonService,
  ) {}

  async findAll(search?: string): Promise<AllPreachersResponse> {
    try {
      const term = search?.trim();
      const queryBuilder =
        this.preacherRepository.createQueryBuilder('preacher');
      queryBuilder.leftJoinAndSelect('preacher.cover', 'cover');
      if (term) {
        queryBuilder.where("preacher.name ILIKE :pattern ESCAPE '!'", {
          pattern: `%${escapeLikePattern(term)}%`,
        });
      }
      queryBuilder
        .orderBy('preacher.name', 'ASC')
        .addOrderBy('preacher.id', 'ASC');
      const [preachers, count] = await queryBuilder.getManyAndCount();
      return {
        preachers: preachers.map((preacher) => this.toResponse(preacher)),
        count,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findAllPreachers', error);
    }
  }

  async findOne(id: string): Promise<NormalizedPreacherResponse> {
    try {
      const preacher = await this.preacherRepository.findOne({
        where: { id },
        relations: { cover: true },
      });
      if (!preacher) {
        throw new NotFoundException(`Preacher with id "${id}" not found`);
      }
      return this.toResponse(preacher);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findOnePreacherItem', error);
    }
  }

  async findSermons(
    id: string,
    query: PreacherSermonsQuery,
  ): Promise<AllSermonsResponse> {
    try {
      await this.findOne(id);
      return await this.sermonService.findAllByPreacher(id, query);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findSermons', error);
    }
  }

  async create(
    createPreacherDto: CreatePreacherDto,
  ): Promise<NormalizedPreacherResponse> {
    try {
      if (createPreacherDto.coverId) {
        await this.coversService.assertExists(createPreacherDto.coverId);
      }
      const preacher = this.preacherRepository.create({
        name: createPreacherDto.name,
        coverId: createPreacherDto.coverId ?? null,
      });
      const savedPreacher = await this.preacherRepository.save(preacher);
      return await this.findOne(savedPreacher.id);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'createPreacher', error);
    }
  }

  async update(
    id: string,
    updatePreacherDto: UpdatePreacherDto,
  ): Promise<StatusPreacherResponse> {
    try {
      const preacher = await this.preacherRepository.findOne({
        where: { id },
      });
      if (!preacher) {
        throw new NotFoundException(`Preacher with id "${id}" not found`);
      }

      if (updatePreacherDto.name !== undefined) {
        preacher.name = updatePreacherDto.name;
      }
      if (updatePreacherDto.coverId !== undefined) {
        if (updatePreacherDto.coverId) {
          await this.coversService.assertExists(updatePreacherDto.coverId);
        }
        preacher.coverId = updatePreacherDto.coverId;
      }

      await this.preacherRepository.save(preacher);
      return { status: 'success' };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'update', error);
    }
  }

  async remove(id: string): Promise<StatusPreacherResponse> {
    try {
      const existingPreacher = await this.preacherRepository.findOne({
        where: { id },
      });
      if (!existingPreacher) {
        throw new NotFoundException(`Preacher with id "${id}" not found`);
      }
      // The FK cascades on sermon_preacher / playlist_preacher unlink the
      // preacher; the cover row is left untouched (ON DELETE SET NULL only
      // fires when a cover itself is deleted).
      await this.preacherRepository.delete(id);
      return { status: 'success' };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'remove', error);
    }
  }

  private toResponse(preacher: PreacherEntity): NormalizedPreacherResponse {
    return toPreacherResponse(preacher, (fileName) =>
      this.minioService.buildFileUrl(fileName),
    );
  }
}
