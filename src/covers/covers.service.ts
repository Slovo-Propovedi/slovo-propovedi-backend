import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MinioService } from 'src/minio/minio.service';
import { toInternalServerError } from 'src/shared/internal-error';
import { Repository } from 'typeorm';
import {
  analyzeCoverImage,
  BlurhashComponents,
  CoverImageAnalysis,
  DEFAULT_BLURHASH_COMPONENTS,
} from './cover-analysis';
import { CoverResponse, toCoverResponse } from './cover.mapper';
import { CoverEntity } from './entities/cover.entity';

export interface CreateCoverResult {
  cover: CoverResponse;
  created: boolean;
}

@Injectable()
export class CoversService {
  private readonly logger = new Logger(CoversService.name);

  constructor(
    @InjectRepository(CoverEntity)
    private readonly coversRepository: Repository<CoverEntity>,
    private readonly minioService: MinioService,
  ) {}

  /**
   * Creates a cover (idempotent by fileName) and persists the computed colours
   * and blurhash immediately. A repeated POST for the same image returns the
   * existing row instead of duplicating it — clients reuse covers freely.
   */
  async create(dto: {
    fileName: string;
    blurhashComponents?: BlurhashComponents;
  }): Promise<CreateCoverResult> {
    try {
      const existing = await this.coversRepository.findOne({
        where: { fileName: dto.fileName },
      });
      if (existing) {
        return { cover: this.toResponse(existing), created: false };
      }

      const analysis = await this.analyze(dto.fileName, dto.blurhashComponents);
      const cover = this.coversRepository.create({
        fileName: dto.fileName,
        ...analysis,
      });

      try {
        const saved = await this.coversRepository.save(cover);
        return { cover: this.toResponse(saved), created: true };
      } catch (error) {
        // Two concurrent creates can both miss the SELECT; the unique index on
        // file_name decides. The loser returns the winner's row.
        const winner = await this.coversRepository.findOne({
          where: { fileName: dto.fileName },
        });
        if (winner) {
          return { cover: this.toResponse(winner), created: false };
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'createCover', error);
    }
  }

  // `null` is a valid "not found" for callers that map it to 404 themselves.
  async findOne(id: string): Promise<CoverResponse | null> {
    try {
      const cover = await this.coversRepository.findOne({ where: { id } });
      return cover ? this.toResponse(cover) : null;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findOneCover', error);
    }
  }

  /** All covers; the contract promises no server-side ordering. */
  async findAll(): Promise<CoverResponse[]> {
    try {
      const covers = await this.coversRepository.find();
      return covers.map((cover) => this.toResponse(cover));
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findAllCovers', error);
    }
  }

  // Same "not found" contract as findOne; `file_name` is UNIQUE.
  async findByFileName(fileName: string): Promise<CoverResponse | null> {
    try {
      const cover = await this.coversRepository.findOne({
        where: { fileName },
      });
      return cover ? this.toResponse(cover) : null;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findByFileNameCover', error);
    }
  }

  /**
   * Recomputes every value WITHOUT persisting anything. The client shows the
   * result and saves the colours and BlurHash it accepts through PATCH.
   */
  async recalculate(
    id: string,
    components?: BlurhashComponents,
  ): Promise<CoverResponse> {
    try {
      const cover = await this.getEntity(id);
      const analysis = await this.analyze(cover.fileName, components);
      return this.toResponse({ ...cover, ...analysis });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'recalculateCover', error);
    }
  }

  /**
   * Persists provided values. A `fileName` swaps the image: the server
   * recomputes colours + blurhash from the new file, then applies explicitly
   * provided values on top. Absent keys and explicit nulls keep their old
   * meaning (`null` still clears a colour).
   */
  async update(
    id: string,
    dto: {
      fileName?: string;
      primaryColor?: string | null;
      bottomColor?: string | null;
      blurhash?: string;
    },
  ): Promise<CoverResponse> {
    try {
      const cover = await this.getEntity(id);
      if (dto.fileName !== undefined) {
        await this.assertFileIsFree(id, dto.fileName);
        const analysis = await this.analyze(dto.fileName);
        cover.fileName = dto.fileName;
        cover.primaryColor = analysis.primaryColor;
        cover.bottomColor = analysis.bottomColor;
        cover.blurhash = analysis.blurhash;
      }
      if (dto.primaryColor !== undefined) {
        cover.primaryColor = dto.primaryColor;
      }
      if (dto.bottomColor !== undefined) {
        cover.bottomColor = dto.bottomColor;
      }
      if (dto.blurhash !== undefined) {
        cover.blurhash = dto.blurhash;
      }
      const saved = await this.coversRepository.save(cover);
      return this.toResponse(saved);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'updateCover', error);
    }
  }

  /** One file has exactly one cover (UNIQUE `file_name`); swapping to a file
   * that already has another cover is a conflict, not a 500. */
  private async assertFileIsFree(
    coverId: string,
    fileName: string,
  ): Promise<void> {
    const existing = await this.coversRepository.findOne({
      where: { fileName },
    });
    if (existing && existing.id !== coverId) {
      throw new ConflictException(
        `Cover for file "${fileName}" already exists`,
      );
    }
  }

  /** Fails fast when a sermon/playlist references a non-existent cover. */
  async assertExists(id: string): Promise<void> {
    const cover = await this.coversRepository.findOne({
      select: { id: true },
      where: { id },
    });
    if (!cover) {
      throw new NotFoundException(`Cover with id "${id}" not found`);
    }
  }

  private async getEntity(id: string): Promise<CoverEntity> {
    const cover = await this.coversRepository.findOne({ where: { id } });
    if (!cover) {
      throw new NotFoundException(`Cover with id "${id}" not found`);
    }
    return cover;
  }

  private async analyze(
    fileName: string,
    components?: BlurhashComponents,
  ): Promise<CoverImageAnalysis> {
    if (!MinioService.isImageFile(fileName)) {
      throw new BadRequestException(
        `"${fileName}" is not an image — covers can only be built from stored images`,
      );
    }

    let image: Buffer;
    try {
      image = await this.minioService.readThumbnailOrOriginal(fileName);
    } catch {
      throw new NotFoundException(
        `Cover image "${fileName}" not found in storage`,
      );
    }

    try {
      return await analyzeCoverImage(
        image,
        components ?? DEFAULT_BLURHASH_COMPONENTS,
      );
    } catch {
      throw new BadRequestException(
        `Cover image "${fileName}" could not be decoded`,
      );
    }
  }

  private toResponse(cover: CoverEntity): CoverResponse {
    return toCoverResponse(cover, (fileName) =>
      this.minioService.buildFileUrl(fileName),
    );
  }
}
