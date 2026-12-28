import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ZodResponse } from 'nestjs-zod';
import { PreacherService } from './preacher.service';
import { CreatePreacherDto } from './dto/create-preacher.dto';
import { UpdatePreacherDto } from './dto/update-preacher.dto';
import { FindAllPreachersQueryDto } from './dto/find-all-preachers-query.dto';
import { FindSermonsQueryDto } from './dto/find-sermons-query.dto';
import { PreacherResponseDto } from './dto/preacher-response.dto';
import { AllPreachersResponseDto } from './dto/all-preachers-response.dto';
import { AllPreacherSermonsResponseDto } from './dto/all-preacher-sermons-response.dto';
import { StatusPreacherResponseDto } from './dto/status-preacher-response.dto';
import { AuthGuard } from '../auth/guard/auth.guard';
import { RolesGuard } from '../auth/guard/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/user-role.enum';
import { IdParamDto } from '../shared/dto/id-param.dto';

@Controller('preachers')
export class PreacherController {
  constructor(private readonly preacherService: PreacherService) {}

  @Post()
  @Roles(UserRole.Admin, UserRole.Moderator)
  @UseGuards(AuthGuard, RolesGuard)
  @ZodResponse({ type: PreacherResponseDto })
  async create(
    @Body() createPreacherDto: CreatePreacherDto,
  ): Promise<PreacherResponseDto> {
    return await this.preacherService.create(createPreacherDto);
  }

  @Get()
  @ZodResponse({ type: AllPreachersResponseDto })
  async findAll(
    @Query() query: FindAllPreachersQueryDto,
  ): Promise<AllPreachersResponseDto> {
    return await this.preacherService.findAll(query.search);
  }

  @Get(':id')
  @ZodResponse({ type: PreacherResponseDto })
  async findOne(@Param() params: IdParamDto): Promise<PreacherResponseDto> {
    return await this.preacherService.findOne(params.id);
  }

  @Get(':id/sermons')
  @ZodResponse({ type: AllPreacherSermonsResponseDto })
  async findSermons(
    @Param() params: IdParamDto,
    @Query() query: FindSermonsQueryDto,
  ): Promise<AllPreacherSermonsResponseDto> {
    return await this.preacherService.findSermons(params.id, query);
  }

  @Patch(':id')
  @Roles(UserRole.Admin, UserRole.Moderator)
  @UseGuards(AuthGuard, RolesGuard)
  @ZodResponse({ type: StatusPreacherResponseDto })
  async update(
    @Param() params: IdParamDto,
    @Body() updatePreacherDto: UpdatePreacherDto,
  ): Promise<StatusPreacherResponseDto> {
    return await this.preacherService.update(params.id, updatePreacherDto);
  }

  @Delete(':id')
  @Roles(UserRole.Admin, UserRole.Moderator)
  @UseGuards(AuthGuard, RolesGuard)
  @ZodResponse({ type: StatusPreacherResponseDto })
  async remove(
    @Param() params: IdParamDto,
  ): Promise<StatusPreacherResponseDto> {
    return await this.preacherService.remove(params.id);
  }
}
